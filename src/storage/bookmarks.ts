import AsyncStorage from '@react-native-async-storage/async-storage';

export const BOOKMARKS_STORAGE_KEY = 'incident_queue:bookmarks';

/**
 * Reads persisted bookmarks. Corrupt or unreadable data is treated as "no bookmarks"
 * instead of throwing, so a bad value can never crash the screen.
 */
export async function loadBookmarks(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return Array.from(new Set(parsed.filter((id): id is string => typeof id === 'string')));
  } catch {
    return [];
  }
}

/**
 * Returns a writer that serializes AsyncStorage writes and coalesces bursts.
 *
 * In-memory state is the source of truth; storage is only a mirror. Writes run one at a
 * time and each write persists the *latest* snapshot, so rapid toggles can never
 * interleave a stale read-modify-write and drop a bookmark.
 */
export function createBookmarkWriter() {
  let chain: Promise<void> = Promise.resolve();
  let pending: string[] | null = null;

  return function write(ids: string[]): Promise<void> {
    pending = ids;
    chain = chain.then(async () => {
      if (pending === null) {
        return; // A previous link in the chain already wrote the newest snapshot.
      }
      const snapshot = pending;
      pending = null;
      try {
        await AsyncStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(snapshot));
      } catch {
        // Best effort: in-memory state stays correct and the next toggle retries the write.
      }
    });
    return chain;
  };
}
