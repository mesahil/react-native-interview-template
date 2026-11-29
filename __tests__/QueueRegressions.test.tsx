import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { BOOKMARKS_STORAGE_KEY } from '../src/context/QueueContext';
import { IncidentQueueScreen } from '../src/screens/IncidentQueueScreen';
import { alertFeed } from '../src/services/alertFeed';
import { incidentApi } from '../src/services/incidentApi';

async function advance(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

async function renderScreen() {
  const result = await render(<IncidentQueueScreen />);
  await advance(100);
  return result;
}

async function storedBookmarks(): Promise<string[]> {
  const raw = await AsyncStorage.getItem(BOOKMARKS_STORAGE_KEY);
  return raw ? (JSON.parse(raw) as string[]) : [];
}

/**
 * Give AsyncStorage real-device latency so read-modify-write races can interleave.
 * The jest mock's methods are already jest.fn()s, so wrap their implementations.
 */
const storageGet = AsyncStorage.getItem as jest.Mock;
const storageSet = AsyncStorage.setItem as jest.Mock;
const realGetImpl = storageGet.getMockImplementation()!;
const realSetImpl = storageSet.getMockImplementation()!;

function slowStorage(ms: number) {
  storageGet.mockImplementation((key: string) => {
    const value = realGetImpl(key); // snapshot now, deliver later (a stale read)
    return new Promise((resolve) => setTimeout(() => resolve(value), ms));
  });
  storageSet.mockImplementation(
    (key: string, value: string) =>
      new Promise((resolve) => setTimeout(() => resolve(realSetImpl(key, value)), ms)),
  );
}

function restoreStorage() {
  storageGet.mockImplementation(realGetImpl);
  storageSet.mockImplementation(realSetImpl);
}

beforeEach(async () => {
  jest.useFakeTimers();
  await AsyncStorage.clear();
  incidentApi.reset();
  alertFeed.reset();
});

afterEach(async () => {
  await cleanup();
  restoreStorage();
  jest.restoreAllMocks();
  alertFeed.reset();
  incidentApi.reset();
  jest.useRealTimers();
});

describe('Ticket 1: out-of-order search responses', () => {
  test('a slow response for an older query never overwrites the latest results', async () => {
    await renderScreen();
    // 'a' (older keystroke) is slow; 'payment' (latest) is fast.
    incidentApi.setLatencyResolver((q) => (q === 'payment' ? 20 : 300));

    await fireEvent.changeText(screen.getByTestId('search-input'), 'a');
    await fireEvent.changeText(screen.getByTestId('search-input'), 'payment');

    await advance(50);
    expect(screen.getByTestId('incident-row-INC-001')).toBeOnTheScreen();
    expect(screen.queryByTestId('incident-row-INC-002')).toBeNull();

    // Old bug: the 'a' response landed here and replaced the 'payment' results.
    await advance(400);
    expect(screen.getByTestId('incident-row-INC-001')).toBeOnTheScreen();
    expect(screen.queryByTestId('incident-row-INC-002')).toBeNull();
    expect(screen.queryByText('Searching...')).toBeNull();
  });
});

describe('Ticket 2: row state leaking across recycled cells', () => {
  test('expanded state and draft note stay with their incident when the list changes', async () => {
    await renderScreen();

    await fireEvent.press(screen.getByTestId('expand-button-INC-001'));
    await fireEvent.changeText(screen.getByTestId('note-input-INC-001'), 'db failover in progress');

    // INC-001 is P1, so filtering to P2 puts a different incident in the first cell.
    await fireEvent.press(screen.getByTestId('severity-filter-P2'));
    expect(screen.queryByTestId('incident-row-INC-001')).toBeNull();
    expect(screen.queryByTestId('note-input-INC-002')).toBeNull();
    expect(screen.queryByDisplayValue('db failover in progress')).toBeNull();

    await fireEvent.press(screen.getByTestId('severity-filter-ALL'));
    expect(screen.getByTestId('note-input-INC-001')).toHaveDisplayValue('db failover in progress');
  });
});

describe('Ticket 4: bookmarks lost on rapid taps', () => {
  test('rapid taps after hydration persist every bookmark', async () => {
    slowStorage(30);
    await render(<IncidentQueueScreen />);
    await advance(100); // hydration finished

    await fireEvent.press(screen.getByTestId('bookmark-button-INC-001'));
    await fireEvent.press(screen.getByTestId('bookmark-button-INC-002'));
    await fireEvent.press(screen.getByTestId('bookmark-button-INC-003'));
    await advance(500);

    for (const id of ['INC-001', 'INC-002', 'INC-003']) {
      expect(screen.getByTestId(`bookmark-button-${id}`)).toHaveTextContent('Saved');
    }
    restoreStorage();
    expect((await storedBookmarks()).sort()).toEqual(['INC-001', 'INC-002', 'INC-003']);
  });

  test('taps made before storage hydration finishes are merged, not overwritten', async () => {
    await AsyncStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(['INC-010']));
    slowStorage(200);

    await render(<IncidentQueueScreen />);
    // Tap right after launch, before the initial read has resolved.
    await fireEvent.press(screen.getByTestId('bookmark-button-INC-001'));
    await fireEvent.press(screen.getByTestId('bookmark-button-INC-002'));
    await advance(1000);

    for (const id of ['INC-001', 'INC-002', 'INC-010']) {
      expect(screen.getByTestId(`bookmark-button-${id}`)).toHaveTextContent('Saved');
    }
    restoreStorage();
    expect((await storedBookmarks()).sort()).toEqual(['INC-001', 'INC-002', 'INC-010']);
  });

  test('bookmarks survive an app reload', async () => {
    const first = await renderScreen();
    await fireEvent.press(screen.getByTestId('bookmark-button-INC-001'));
    await fireEvent.press(screen.getByTestId('bookmark-button-INC-002'));
    await advance(50);
    await first.unmount();

    await renderScreen();
    expect(screen.getByTestId('bookmark-button-INC-001')).toHaveTextContent('Saved');
    expect(screen.getByTestId('bookmark-button-INC-002')).toHaveTextContent('Saved');
    expect(screen.getByTestId('bookmarked-only-toggle')).toHaveTextContent('Saved (2)');
  });

  test('corrupt stored bookmarks do not crash toggling', async () => {
    await AsyncStorage.setItem(BOOKMARKS_STORAGE_KEY, '{not json');
    await renderScreen();
    await fireEvent.press(screen.getByTestId('bookmark-button-INC-001'));
    await advance(50);
    expect(await storedBookmarks()).toEqual(['INC-001']);
  });
});

describe('Ticket 5 and lifecycle leaks: AppState and the alert feed', () => {
  function captureAppState() {
    const handlers: ((state: AppStateStatus) => void)[] = [];
    const remove = jest.fn();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      handlers.push(handler as (state: AppStateStatus) => void);
      return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    const fire = async (state: AppStateStatus) => {
      await act(async () => {
        handlers.forEach((handler) => handler(state));
      });
    };
    return { fire, remove, handlers };
  }

  test('returning to the app refreshes with the current query and filters', async () => {
    const appState = captureAppState();
    await renderScreen();

    await fireEvent.changeText(screen.getByTestId('search-input'), 'payment');
    await fireEvent.press(screen.getByTestId('severity-filter-P1'));
    await advance(100);
    expect(screen.queryByTestId('incident-row-INC-002')).toBeNull();

    await appState.fire('background');
    await appState.fire('active');
    await advance(300);

    expect(screen.getByTestId('search-input')).toHaveDisplayValue('payment');
    expect(screen.getByTestId('incident-row-INC-001')).toBeOnTheScreen();
    expect(screen.queryByTestId('incident-row-INC-002')).toBeNull();
    expect(screen.queryByTestId('incident-row-INC-003')).toBeNull(); // P1, but not a payment incident
  });

  test('foreground cycles do not stack feed listeners or double-count alerts', async () => {
    const appState = captureAppState();
    await renderScreen();
    expect(alertFeed.getListenerCount()).toBe(1);

    for (let i = 0; i < 3; i += 1) {
      await appState.fire('background');
      await appState.fire('active');
    }
    await advance(100);
    expect(alertFeed.getListenerCount()).toBe(1);

    await act(async () => {
      alertFeed.emit({ eventId: 'e1', incidentId: 'INC-001', deltaAlerts: 1, timestamp: Date.now() });
    });
    expect(screen.getByTestId('live-alert-count')).toHaveTextContent('1');
  });

  test('unmounting removes the feed listener, stops the feed and removes the AppState listener', async () => {
    const appState = captureAppState();
    const stopSpy = jest.spyOn(alertFeed, 'stop');
    const { unmount } = await renderScreen();

    await unmount();

    expect(alertFeed.getListenerCount()).toBe(0);
    expect(stopSpy).toHaveBeenCalled();
    expect(appState.remove).toHaveBeenCalledTimes(appState.handlers.length);
  });

  test('unmounting mid-search aborts the request', async () => {
    const abortSpy = jest.spyOn(AbortController.prototype, 'abort');
    incidentApi.setLatencyResolver(() => 500);
    const { unmount } = await render(<IncidentQueueScreen />);
    await unmount();
    expect(abortSpy).toHaveBeenCalled();
    await advance(600);
  });
});

describe('Part 2: optimistic acknowledge', () => {
  test('acknowledging flips the row to ACK immediately and keeps it after the server confirms', async () => {
    incidentApi.setAckLatencyMs(500);
    await renderScreen();

    expect(screen.getByTestId('status-badge-INC-001')).toHaveTextContent('OPEN');
    await fireEvent.press(screen.getByTestId('ack-button-INC-001'));

    expect(screen.getByTestId('status-badge-INC-001')).toHaveTextContent('ACK');
    expect(screen.queryByTestId('ack-button-INC-001')).toBeNull();

    await advance(600);
    expect(screen.getByTestId('status-badge-INC-001')).toHaveTextContent('ACK');
    expect(screen.queryByTestId('action-error-banner')).toBeNull();
  });

  test('only OPEN incidents get an Acknowledge button', async () => {
    await renderScreen();
    expect(screen.getByTestId('ack-button-INC-001')).toBeOnTheScreen();
    expect(screen.queryByTestId('ack-button-INC-005')).toBeNull(); // ACK
    expect(screen.queryByTestId('ack-button-INC-010')).toBeNull(); // RESOLVED
  });

  test('a failed acknowledge rolls back only that incident and shows an error banner', async () => {
    incidentApi.failNextAck(1);
    await renderScreen();

    await fireEvent.press(screen.getByTestId('ack-button-INC-001')); // will fail
    await fireEvent.press(screen.getByTestId('ack-button-INC-002')); // will succeed
    expect(screen.getByTestId('status-badge-INC-001')).toHaveTextContent('ACK');
    expect(screen.getByTestId('status-badge-INC-002')).toHaveTextContent('ACK');

    await advance(200);

    expect(screen.getByTestId('status-badge-INC-001')).toHaveTextContent('OPEN');
    expect(screen.getByTestId('ack-button-INC-001')).toBeOnTheScreen();
    expect(screen.getByTestId('status-badge-INC-002')).toHaveTextContent('ACK');
    expect(screen.getByTestId('action-error-banner')).toHaveTextContent(
      /Unable to acknowledge INC-001\. Please retry\./,
    );

    await fireEvent.press(screen.getByTestId('action-error-banner'));
    expect(screen.queryByTestId('action-error-banner')).toBeNull();
  });

  test('a search that lands while an acknowledge is in flight does not undo it', async () => {
    incidentApi.setAckLatencyMs(500);
    await renderScreen();

    await fireEvent.press(screen.getByTestId('ack-button-INC-001'));
    await fireEvent.changeText(screen.getByTestId('search-input'), 'payment');
    await advance(100); // search resolves with the server still saying OPEN

    expect(screen.getByTestId('status-badge-INC-001')).toHaveTextContent('ACK');
    await advance(500);
    expect(screen.getByTestId('status-badge-INC-001')).toHaveTextContent('ACK');
  });
});
