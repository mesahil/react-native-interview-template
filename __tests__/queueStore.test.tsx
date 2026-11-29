import AsyncStorage from '@react-native-async-storage/async-storage';
import { incidentApi } from '../src/services/incidentApi';
import { createQueueStore } from '../src/store/queueStore';

beforeEach(async () => {
  jest.useFakeTimers();
  await AsyncStorage.clear();
  incidentApi.reset();
});

afterEach(() => {
  jest.restoreAllMocks();
  incidentApi.reset();
  jest.useRealTimers();
});

describe('queueStore.acknowledge', () => {
  test('rapid repeated acknowledges for one incident send a single request', async () => {
    const store = createQueueStore();
    const spy = jest.spyOn(incidentApi, 'acknowledgeIncident');

    const first = store.getState().acknowledge('INC-001');
    const second = store.getState().acknowledge('INC-001');
    const third = store.getState().acknowledge('INC-001');
    expect(store.getState().pendingAcks['INC-001']).toBe(true);

    await jest.advanceTimersByTimeAsync(200);
    await Promise.all([first, second, third]);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(store.getState().incidentsById['INC-001'].status).toBe('ACK');
    expect(store.getState().pendingAcks['INC-001']).toBeUndefined();
  });

  test('rollback does not clobber a newer status from the live feed', async () => {
    incidentApi.failNextAck(1);
    const store = createQueueStore();

    const pending = store.getState().acknowledge('INC-001');
    store.getState().applyLiveAlert({
      eventId: 'e1',
      incidentId: 'INC-001',
      status: 'RESOLVED',
      timestamp: Date.now(),
    });
    await jest.advanceTimersByTimeAsync(200);
    await pending;

    expect(store.getState().incidentsById['INC-001'].status).toBe('RESOLVED');
    expect(store.getState().actionError).toMatch('INC-001');
  });
});

describe('queueStore search merging', () => {
  test('unchanged incidents keep object identity so memoized rows skip re-rendering', async () => {
    const store = createQueueStore();
    const before = store.getState().incidentsById['INC-002'];

    const results = incidentApi.searchIncidents('');
    await jest.advanceTimersByTimeAsync(100);
    store.getState().applySearchResults(await results);

    expect(store.getState().incidentsById['INC-002']).toBe(before);
  });
});
