import { createStore } from 'zustand/vanilla';
import { incidentApi } from '../services/incidentApi';
import { createBookmarkWriter } from '../storage/bookmarks';
import type { Incident, LiveAlertEvent, SeverityFilter } from '../types/incident';

/** Per-incident UI state, keyed by incident id so it can never leak into a recycled cell. */
export interface RowUiState {
  expanded: boolean;
  draftNote: string;
}

const DEFAULT_ROW_UI: RowUiState = { expanded: false, draftNote: '' };

export interface QueueState {
  incidentsById: Record<string, Incident>;
  /** Ids returned by the latest completed search, in server order. */
  resultIds: string[];
  bookmarkedIds: string[];
  rowUi: Record<string, RowUiState>;
  pendingAcks: Record<string, true>;
  query: string;
  severity: SeverityFilter;
  bookmarkedOnly: boolean;
  isLoading: boolean;
  liveAlertCount: number;
  lastSyncedAt: number;
  actionError: string | null;

  setQuery: (next: string) => void;
  setSeverity: (next: SeverityFilter) => void;
  toggleBookmarkedOnly: () => void;
  toggleExpanded: (id: string) => void;
  setDraftNote: (id: string, note: string) => void;
  toggleBookmark: (id: string) => void;
  hydrateBookmarks: (stored: string[]) => void;
  applySearchResults: (results: Incident[]) => void;
  setLoading: (loading: boolean) => void;
  applyLiveAlert: (event: LiveAlertEvent) => void;
  acknowledge: (id: string) => Promise<void>;
  dismissActionError: () => void;
}

export type QueueStore = ReturnType<typeof createQueueStore>;

function sameIncident(a: Incident, b: Incident): boolean {
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.service === b.service &&
    a.severity === b.severity &&
    a.status === b.status &&
    a.alertCount === b.alertCount &&
    a.updatedAt === b.updatedAt &&
    a.summary === b.summary
  );
}

function indexById(incidents: Incident[]): Record<string, Incident> {
  const byId: Record<string, Incident> = {};
  for (const item of incidents) {
    byId[item.id] = item;
  }
  return byId;
}

export function createQueueStore() {
  const initial = incidentApi.getSeedIncidents();
  const writeBookmarks = createBookmarkWriter();

  // Bookmark taps that happen before storage hydration finishes. Applied on top of the
  // stored list so a slow initial read can't overwrite them.
  let bookmarksHydrated = false;
  const preHydrationToggles = new Map<string, boolean>();

  return createStore<QueueState>()((set, get) => ({
    incidentsById: indexById(initial),
    resultIds: initial.map((item) => item.id),
    bookmarkedIds: [],
    rowUi: {},
    pendingAcks: {},
    query: '',
    severity: 'ALL',
    bookmarkedOnly: false,
    isLoading: false,
    liveAlertCount: 0,
    lastSyncedAt: Date.now(),
    actionError: null,

    setQuery: (query) => set({ query }),
    setSeverity: (severity) => set({ severity }),
    toggleBookmarkedOnly: () => set((s) => ({ bookmarkedOnly: !s.bookmarkedOnly })),

    toggleExpanded: (id) =>
      set((s) => {
        const current = s.rowUi[id] ?? DEFAULT_ROW_UI;
        return { rowUi: { ...s.rowUi, [id]: { ...current, expanded: !current.expanded } } };
      }),

    setDraftNote: (id, draftNote) =>
      set((s) => {
        const current = s.rowUi[id] ?? DEFAULT_ROW_UI;
        return { rowUi: { ...s.rowUi, [id]: { ...current, draftNote } } };
      }),

    toggleBookmark: (id) => {
      const wasBookmarked = get().bookmarkedIds.includes(id);
      const next = wasBookmarked
        ? get().bookmarkedIds.filter((existing) => existing !== id)
        : [...get().bookmarkedIds, id];
      set({ bookmarkedIds: next });

      if (!bookmarksHydrated) {
        preHydrationToggles.set(id, !wasBookmarked);
        return;
      }
      void writeBookmarks(next);
    },

    hydrateBookmarks: (stored) => {
      if (bookmarksHydrated) {
        return;
      }
      bookmarksHydrated = true;

      let merged = [...stored];
      for (const [id, shouldBeSaved] of preHydrationToggles) {
        merged = merged.filter((existing) => existing !== id);
        if (shouldBeSaved) {
          merged.push(id);
        }
      }
      set({ bookmarkedIds: merged });

      if (preHydrationToggles.size > 0) {
        preHydrationToggles.clear();
        void writeBookmarks(merged);
      }
    },

    applySearchResults: (results) =>
      set((s) => {
        const incidentsById = { ...s.incidentsById };
        for (const server of results) {
          const local = incidentsById[server.id];
          let next: Incident = server;
          if (local) {
            // The mock server never records live-feed deltas, so keep the higher count
            // rather than visibly rewinding alerts on every search.
            next = {
              ...server,
              alertCount: Math.max(local.alertCount, server.alertCount),
              updatedAt: Math.max(local.updatedAt, server.updatedAt),
            };
          }
          // A search that lands while an acknowledge is in flight must not undo the
          // optimistic update.
          if (s.pendingAcks[server.id] && next.status === 'OPEN') {
            next = { ...next, status: 'ACK' };
          }
          // Reuse the existing object when nothing changed so memoized rows skip rendering.
          incidentsById[server.id] = local && sameIncident(local, next) ? local : next;
        }
        return {
          incidentsById,
          resultIds: results.map((item) => item.id),
          lastSyncedAt: Date.now(),
        };
      }),

    setLoading: (isLoading) => set({ isLoading }),

    applyLiveAlert: (event) =>
      set((s) => {
        const existing = s.incidentsById[event.incidentId];
        if (!existing) {
          return { liveAlertCount: s.liveAlertCount + 1 };
        }
        const updated: Incident = {
          ...existing,
          alertCount: existing.alertCount + (event.deltaAlerts ?? 1),
          status: event.status ?? existing.status,
          summary: event.summary ?? existing.summary,
          updatedAt: event.timestamp,
        };
        return {
          liveAlertCount: s.liveAlertCount + 1,
          incidentsById: { ...s.incidentsById, [event.incidentId]: updated },
        };
      }),

    acknowledge: async (id) => {
      const state = get();
      const incident = state.incidentsById[id];
      if (!incident || incident.status !== 'OPEN' || state.pendingAcks[id]) {
        return; // Not acknowledgeable, or a request for this incident is already in flight.
      }

      set((s) => ({
        pendingAcks: { ...s.pendingAcks, [id]: true },
        incidentsById: { ...s.incidentsById, [id]: { ...incident, status: 'ACK' } },
      }));

      const clearPending = (s: QueueState) => {
        const pendingAcks = { ...s.pendingAcks };
        delete pendingAcks[id];
        return pendingAcks;
      };

      try {
        const confirmed = await incidentApi.acknowledgeIncident(id);
        set((s) => {
          const current = s.incidentsById[id];
          return {
            pendingAcks: clearPending(s),
            incidentsById: current
              ? {
                  ...s.incidentsById,
                  [id]: {
                    ...current,
                    // Don't overwrite a newer status (e.g. RESOLVED from the live feed).
                    status: current.status === 'ACK' ? confirmed.status : current.status,
                    updatedAt: Math.max(current.updatedAt, confirmed.updatedAt),
                  },
                }
              : s.incidentsById,
          };
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : `Unable to acknowledge ${id}.`;
        set((s) => {
          const current = s.incidentsById[id];
          // Roll back only this incident, and only if nothing newer (e.g. a live RESOLVED
          // event) has changed its status since the optimistic update.
          const shouldRollBack = current?.status === 'ACK';
          return {
            pendingAcks: clearPending(s),
            actionError: message,
            incidentsById:
              current && shouldRollBack
                ? { ...s.incidentsById, [id]: { ...current, status: 'OPEN' } }
                : s.incidentsById,
          };
        });
      }
    },

    dismissActionError: () => set({ actionError: null }),
  }));
}

/** Ids currently visible after severity / saved-only filtering. */
export function selectVisibleIds(s: QueueState): string[] {
  return s.resultIds.filter((id) => {
    const item = s.incidentsById[id];
    if (!item) {
      return false;
    }
    if (s.severity !== 'ALL' && item.severity !== s.severity) {
      return false;
    }
    if (s.bookmarkedOnly && !s.bookmarkedIds.includes(id)) {
      return false;
    }
    return true;
  });
}
