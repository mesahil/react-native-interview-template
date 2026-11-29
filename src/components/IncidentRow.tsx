import { memo, useCallback } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useQueueStore } from '../context/QueueContext';

interface IncidentRowProps {
  incidentId: string;
}

/**
 * A list row keyed by incident id. All per-row state (expanded, draft note, bookmark,
 * pending acknowledge) lives in the store keyed by id, never in component state, so
 * FlashList cell recycling cannot carry it over to another incident. Each row subscribes
 * only to its own slices, so a change to one incident re-renders only that row.
 */
function IncidentRowComponent({ incidentId }: IncidentRowProps) {
  const incident = useQueueStore((s) => s.incidentsById[incidentId]);
  const bookmarked = useQueueStore((s) => s.bookmarkedIds.includes(incidentId));
  const expanded = useQueueStore((s) => s.rowUi[incidentId]?.expanded ?? false);
  const draftNote = useQueueStore((s) => s.rowUi[incidentId]?.draftNote ?? '');
  const ackPending = useQueueStore((s) => s.pendingAcks[incidentId] === true);
  const toggleBookmark = useQueueStore((s) => s.toggleBookmark);
  const toggleExpanded = useQueueStore((s) => s.toggleExpanded);
  const setDraftNote = useQueueStore((s) => s.setDraftNote);
  const acknowledge = useQueueStore((s) => s.acknowledge);

  const onToggleBookmark = useCallback(() => toggleBookmark(incidentId), [toggleBookmark, incidentId]);
  const onToggleExpanded = useCallback(() => toggleExpanded(incidentId), [toggleExpanded, incidentId]);
  const onChangeNote = useCallback(
    (text: string) => setDraftNote(incidentId, text),
    [setDraftNote, incidentId],
  );
  const onAcknowledge = useCallback(() => {
    void acknowledge(incidentId);
  }, [acknowledge, incidentId]);

  if (!incident) {
    return null;
  }

  return (
    <View style={styles.card} testID={`incident-row-${incident.id}`}>
      <View style={styles.topLine}>
        <View style={styles.badges}>
          <View
            style={[
              styles.severityBadge,
              incident.severity === 'P1'
                ? styles.p1Badge
                : incident.severity === 'P2'
                  ? styles.p2Badge
                  : styles.p3Badge,
            ]}
          >
            <Text style={styles.severityText}>{incident.severity}</Text>
          </View>
          <Text style={styles.idText}>{incident.id}</Text>
          <View
            testID={`status-badge-${incident.id}`}
            style={[
              styles.statusBadge,
              incident.status === 'OPEN'
                ? styles.statusOpen
                : incident.status === 'ACK'
                  ? styles.statusAck
                  : styles.statusResolved,
            ]}
          >
            <Text style={styles.statusText}>{incident.status}</Text>
          </View>
        </View>
        <View style={styles.actions}>
          {incident.status === 'OPEN' ? (
            <Pressable
              testID={`ack-button-${incident.id}`}
              accessibilityRole="button"
              accessibilityLabel={`Acknowledge ${incident.id}`}
              accessibilityState={{ disabled: ackPending }}
              disabled={ackPending}
              onPress={onAcknowledge}
              style={styles.ackBtn}
              hitSlop={8}
            >
              <Text style={styles.ackText}>Acknowledge</Text>
            </Pressable>
          ) : null}
          <Pressable
            testID={`bookmark-button-${incident.id}`}
            accessibilityRole="button"
            accessibilityState={{ selected: bookmarked }}
            accessibilityLabel={bookmarked ? `Remove bookmark ${incident.id}` : `Bookmark ${incident.id}`}
            onPress={onToggleBookmark}
            style={[styles.bookmarkBtn, bookmarked && styles.bookmarkBtnActive]}
            hitSlop={8}
          >
            <Text style={[styles.bookmarkText, bookmarked && styles.bookmarkTextActive]}>
              {bookmarked ? 'Saved' : 'Save'}
            </Text>
          </Pressable>
        </View>
      </View>

      <Text style={styles.title} numberOfLines={1}>
        {incident.title}
      </Text>

      <View style={styles.metaRow}>
        <Text style={styles.service}>{incident.service}</Text>
        <Text style={styles.alerts}>{incident.alertCount} alerts</Text>
        <Pressable
          testID={`expand-button-${incident.id}`}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={onToggleExpanded}
          hitSlop={8}
        >
          <Text style={styles.expandText}>{expanded ? 'Hide details' : 'Details & note'}</Text>
        </Pressable>
      </View>

      {expanded ? (
        <View style={styles.details} testID={`incident-details-${incident.id}`}>
          <Text style={styles.summary}>{incident.summary}</Text>
          <TextInput
            testID={`note-input-${incident.id}`}
            value={draftNote}
            onChangeText={onChangeNote}
            placeholder="Add a quick triage note..."
            placeholderTextColor="#6B7785"
            style={styles.noteInput}
          />
        </View>
      ) : null}
    </View>
  );
}

export const IncidentRow = memo(IncidentRowComponent);

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#131922',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#253040',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 6,
  },
  topLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  badges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  severityBadge: {
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  p1Badge: {
    backgroundColor: '#4A1D24',
  },
  p2Badge: {
    backgroundColor: '#433019',
  },
  p3Badge: {
    backgroundColor: '#1E2D40',
  },
  severityText: {
    color: '#F3F6FA',
    fontSize: 11,
    fontWeight: '700',
  },
  idText: {
    color: '#8D9BAA',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  statusBadge: {
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  statusOpen: {
    backgroundColor: '#3A1D24',
  },
  statusAck: {
    backgroundColor: '#1B3447',
  },
  statusResolved: {
    backgroundColor: '#163527',
  },
  statusText: {
    color: '#DCE4EE',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ackBtn: {
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#5A3A1F',
    backgroundColor: '#2A1E12',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  ackText: {
    color: '#F2B36B',
    fontSize: 12,
    fontWeight: '600',
  },
  bookmarkBtn: {
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#2B3646',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  bookmarkBtnActive: {
    borderColor: '#7AA2FF',
    backgroundColor: '#1A2740',
  },
  bookmarkText: {
    color: '#8D9BAA',
    fontSize: 12,
    fontWeight: '600',
  },
  bookmarkTextActive: {
    color: '#9FBEFF',
  },
  title: {
    color: '#F3F6FA',
    fontSize: 15,
    fontWeight: '600',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  service: {
    color: '#8D9BAA',
    fontSize: 12,
    flexShrink: 1,
  },
  alerts: {
    color: '#A7B4C2',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  expandText: {
    color: '#7AA2FF',
    fontSize: 12,
    fontWeight: '600',
  },
  details: {
    marginTop: 6,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#253040',
    gap: 8,
  },
  summary: {
    color: '#C2CDD9',
    fontSize: 13,
    lineHeight: 18,
  },
  noteInput: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2B3646',
    backgroundColor: '#0E131B',
    color: '#F3F6FA',
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
});
