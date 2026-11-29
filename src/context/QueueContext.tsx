import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useStore } from 'zustand';
import { alertFeed } from '../services/alertFeed';
import { incidentApi } from '../services/incidentApi';
import { loadBookmarks } from '../storage/bookmarks';
import { createQueueStore, type QueueState, type QueueStore } from '../store/queueStore';

export { BOOKMARKS_STORAGE_KEY } from '../storage/bookmarks';

const QueueStoreContext = createContext<QueueStore | null>(null);

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/**
 * Owns one store per mounted screen plus every side effect that feeds it. The context value
 * is the store itself (a stable reference), so the provider never re-renders consumers;
 * components subscribe to narrow slices through `useQueueStore(selector)`.
 */
export function QueueProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createQueueStore);
  const searchControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    // Every search cancels the previous one, so a slow response for an older query can
    // never land after (and overwrite) the newest one.
    const runSearch = (query: string) => {
      searchControllerRef.current?.abort();
      const controller = new AbortController();
      searchControllerRef.current = controller;
      store.getState().setLoading(true);

      incidentApi
        .searchIncidents(query, { signal: controller.signal })
        .then(
          (results) => {
            if (!controller.signal.aborted) {
              store.getState().applySearchResults(results);
            }
          },
          (error: unknown) => {
            if (!isAbortError(error)) {
              console.warn('Incident search failed', error);
            }
          },
        )
        .finally(() => {
          if (searchControllerRef.current === controller) {
            searchControllerRef.current = null;
            store.getState().setLoading(false);
          }
        });
    };

    // Search on mount, then whenever the query changes. Reading the query from the store
    // (not a closure) means the foreground refresh below always uses the current query.
    runSearch(store.getState().query);
    const unsubscribeQuery = store.subscribe((state, prev) => {
      if (state.query !== prev.query) {
        runSearch(state.query);
      }
    });

    // Exactly one feed subscription for the lifetime of the screen.
    const unsubscribeFeed = alertFeed.subscribe((event) => {
      store.getState().applyLiveAlert(event);
    });
    alertFeed.start();

    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        alertFeed.start(); // No-op if already running.
        runSearch(store.getState().query);
      } else if (nextState === 'background') {
        alertFeed.stop();
      }
    });

    return () => {
      appStateSubscription.remove();
      unsubscribeQuery();
      unsubscribeFeed();
      if (alertFeed.getListenerCount() === 0) {
        alertFeed.stop();
      }
      searchControllerRef.current?.abort();
      searchControllerRef.current = null;
    };
  }, [store]);

  useEffect(() => {
    let cancelled = false;
    void loadBookmarks().then((stored) => {
      if (!cancelled) {
        store.getState().hydrateBookmarks(stored);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [store]);

  return <QueueStoreContext.Provider value={store}>{children}</QueueStoreContext.Provider>;
}

function useQueueStoreApi(): QueueStore {
  const store = useContext(QueueStoreContext);
  if (!store) {
    throw new Error('useQueueStore must be used within a QueueProvider');
  }
  return store;
}

/** Subscribe to a slice of queue state. Components re-render only when that slice changes. */
export function useQueueStore<T>(selector: (state: QueueState) => T): T {
  return useStore(useQueueStoreApi(), selector);
}
