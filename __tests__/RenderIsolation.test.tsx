import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { IncidentQueueScreen } from '../src/screens/IncidentQueueScreen';
import { alertFeed } from '../src/services/alertFeed';
import { incidentApi } from '../src/services/incidentApi';

// Count renders per incident by wrapping the real row component (keeping its memo).
const mockRowRenders: Record<string, number> = {};
jest.mock('../src/components/IncidentRow', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const actual = jest.requireActual<typeof import('../src/components/IncidentRow')>(
    '../src/components/IncidentRow',
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const memoized = actual.IncidentRow as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Inner: (props: any) => React.ReactNode = memoized.type ?? memoized;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function CountedRow(props: any) {
    const id: string = props.incidentId ?? props.incident?.id;
    mockRowRenders[id] = (mockRowRenders[id] ?? 0) + 1;
    return Inner(props);
  }
  return { ...actual, IncidentRow: memoized.type ? React.memo(CountedRow) : CountedRow };
});

function resetRenderCounts() {
  for (const key of Object.keys(mockRowRenders)) {
    delete mockRowRenders[key];
  }
}

async function advance(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(async () => {
  jest.useFakeTimers();
  await AsyncStorage.clear();
  incidentApi.reset();
  alertFeed.reset();
  resetRenderCounts();
});

afterEach(async () => {
  await cleanup();
  alertFeed.reset();
  incidentApi.reset();
  jest.useRealTimers();
});

describe('Ticket 3: render isolation', () => {
  test('rows do not re-render while idle (the sync clock ticks every second)', async () => {
    await render(<IncidentQueueScreen />);
    await advance(200);
    resetRenderCounts();

    await advance(3000); // under the 4s ambient alert interval
    expect(mockRowRenders).toEqual({});
  });

  test('bookmarking, acknowledging and live alerts re-render only the affected row', async () => {
    await render(<IncidentQueueScreen />);
    await advance(200);

    resetRenderCounts();
    await fireEvent.press(screen.getByTestId('bookmark-button-INC-005'));
    await advance(10);
    expect(Object.keys(mockRowRenders)).toEqual(['INC-005']);

    resetRenderCounts();
    await fireEvent.press(screen.getByTestId('ack-button-INC-002'));
    await advance(200);
    expect(Object.keys(mockRowRenders)).toEqual(['INC-002']);

    resetRenderCounts();
    await act(async () => {
      alertFeed.emit({ eventId: 'e1', incidentId: 'INC-001', deltaAlerts: 1, timestamp: Date.now() });
    });
    expect(Object.keys(mockRowRenders)).toEqual(['INC-001']);
    expect(screen.getByTestId('live-alert-count')).toHaveTextContent('1');
  });

  test('typing a note re-renders only that row', async () => {
    await render(<IncidentQueueScreen />);
    await advance(200);
    await fireEvent.press(screen.getByTestId('expand-button-INC-003'));

    resetRenderCounts();
    await fireEvent.changeText(screen.getByTestId('note-input-INC-003'), 'checking LB');
    expect(Object.keys(mockRowRenders)).toEqual(['INC-003']);
  });
});
