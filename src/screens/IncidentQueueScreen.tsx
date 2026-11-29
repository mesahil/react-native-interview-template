import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { memo, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { IncidentRow } from '../components/IncidentRow';
import { QueueProvider, useQueueStore } from '../context/QueueContext';
import { formatElapsed } from '../format/time';
import { selectVisibleIds } from '../store/queueStore';
import type { SeverityFilter } from '../types/incident';

const SEVERITY_FILTERS: readonly SeverityFilter[] = ['ALL', 'P1', 'P2', 'P3'];

/** Visible ids, compared shallowly so unrelated store updates don't re-render the list. */
function useVisibleIds(): string[] {
  return useQueueStore(useShallow(selectVisibleIds));
}

/** The 1s clock lives here so ticking re-renders this label and nothing else. */
const SyncStatus = memo(function SyncStatus() {
  const lastSyncedAt = useQueueStore((s) => s.lastSyncedAt);
  const shownCount = useQueueStore((s) => selectVisibleIds(s).length);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Text style={styles.subtitle}>
      Synced {formatElapsed(lastSyncedAt, now)} · {shownCount} shown
    </Text>
  );
});

const LiveAlertCount = memo(function LiveAlertCount() {
  const liveAlertCount = useQueueStore((s) => s.liveAlertCount);
  return (
    <View style={styles.livePill}>
      <Text style={styles.liveLabel}>Live alerts</Text>
      <Text testID="live-alert-count" style={styles.liveValue}>
        {liveAlertCount}
      </Text>
    </View>
  );
});

const SearchInput = memo(function SearchInput() {
  const query = useQueueStore((s) => s.query);
  const setQuery = useQueueStore((s) => s.setQuery);
  return (
    <TextInput
      testID="search-input"
      value={query}
      onChangeText={setQuery}
      placeholder="Search id, title, or service"
      placeholderTextColor="#6B7785"
      autoCapitalize="none"
      autoCorrect={false}
      accessibilityLabel="Search incidents"
      style={styles.search}
    />
  );
});

const Filters = memo(function Filters() {
  const severity = useQueueStore((s) => s.severity);
  const setSeverity = useQueueStore((s) => s.setSeverity);
  const bookmarkedOnly = useQueueStore((s) => s.bookmarkedOnly);
  const toggleBookmarkedOnly = useQueueStore((s) => s.toggleBookmarkedOnly);
  const bookmarkCount = useQueueStore((s) => s.bookmarkedIds.length);

  return (
    <View style={styles.filterContainer}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filters}
        keyboardShouldPersistTaps="handled"
      >
        {SEVERITY_FILTERS.map((option) => {
          const active = option === severity;
          return (
            <Pressable
              key={option}
              testID={`severity-filter-${option}`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setSeverity(option)}
              style={[styles.chip, active && styles.chipSelected]}
            >
              <Text style={[styles.chipText, active && styles.chipTextSelected]}>{option}</Text>
            </Pressable>
          );
        })}
        <Pressable
          testID="bookmarked-only-toggle"
          accessibilityRole="button"
          accessibilityState={{ selected: bookmarkedOnly }}
          onPress={toggleBookmarkedOnly}
          style={[styles.chip, bookmarkedOnly && styles.chipSelected]}
        >
          <Text style={[styles.chipText, bookmarkedOnly && styles.chipTextSelected]}>
            Saved ({bookmarkCount})
          </Text>
        </Pressable>
      </ScrollView>
    </View>
  );
});

const SearchingIndicator = memo(function SearchingIndicator() {
  const isLoading = useQueueStore((s) => s.isLoading);
  return isLoading ? <Text style={styles.syncing}>Searching...</Text> : null;
});

const ActionErrorBanner = memo(function ActionErrorBanner() {
  const actionError = useQueueStore((s) => s.actionError);
  const dismiss = useQueueStore((s) => s.dismissActionError);
  if (!actionError) {
    return null;
  }
  return (
    <Pressable
      testID="action-error-banner"
      accessibilityRole="alert"
      accessibilityHint="Tap to dismiss"
      onPress={dismiss}
      style={styles.errorBanner}
    >
      <Text style={styles.errorText}>{actionError}</Text>
      <Text style={styles.errorDismiss}>Dismiss</Text>
    </Pressable>
  );
});

// Stable module-level callbacks: FlashList never sees a new renderItem/keyExtractor.
const renderItem: ListRenderItem<string> = ({ item }) => <IncidentRow incidentId={item} />;
const keyExtractor = (id: string) => id;
function EmptyState() {
  return <Text style={styles.empty}>No matching incidents</Text>;
}

const IncidentList = memo(function IncidentList() {
  const visibleIds = useVisibleIds();
  return (
    <View style={styles.listWrap}>
      <FlashList
        testID="incident-list"
        data={visibleIds}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={EmptyState}
      />
    </View>
  );
});

function IncidentQueueContent() {
  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>On-Call Queue</Text>
          <SyncStatus />
        </View>
        <LiveAlertCount />
      </View>
      <SearchInput />
      <Filters />
      <SearchingIndicator />
      <ActionErrorBanner />
      <IncidentList />
    </View>
  );
}

export function IncidentQueueScreen() {
  return (
    <QueueProvider>
      <IncidentQueueContent />
    </QueueProvider>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#0D1117',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
  },
  title: {
    color: '#F3F6FA',
    fontSize: 22,
    fontWeight: '700',
  },
  subtitle: {
    color: '#8D9BAA',
    fontSize: 12,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#253040',
    backgroundColor: '#131922',
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  liveLabel: {
    color: '#8D9BAA',
    fontSize: 11,
    fontWeight: '600',
  },
  liveValue: {
    color: '#7AA2FF',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  search: {
    marginTop: 8,
    marginHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#253040',
    backgroundColor: '#131922',
    color: '#F3F6FA',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  filterContainer: {
    height: 48,
    justifyContent: 'center',
  },
  filters: {
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 8,
  },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#253040',
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#131922',
  },
  chipSelected: {
    backgroundColor: '#1A2740',
    borderColor: '#7AA2FF',
  },
  chipText: {
    color: '#8D9BAA',
    fontSize: 12,
    fontWeight: '700',
  },
  chipTextSelected: {
    color: '#D6E4FF',
  },
  syncing: {
    color: '#8D9BAA',
    fontSize: 11,
    paddingHorizontal: 16,
    paddingBottom: 6,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#6B2A33',
    backgroundColor: '#3A1D24',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  errorText: {
    color: '#FFD7DC',
    fontSize: 13,
    flexShrink: 1,
  },
  errorDismiss: {
    color: '#FF9AA8',
    fontSize: 12,
    fontWeight: '700',
  },
  listWrap: {
    flex: 1,
  },
  empty: {
    color: '#8D9BAA',
    textAlign: 'center',
    marginTop: 48,
    fontSize: 15,
  },
});
