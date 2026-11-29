# Decisions

Answer these before the review. A short paragraph each is enough. We will walk through them live.

## 1. Root causes found

**Reported tickets**

1. **Search snaps back.** The search effect never cancelled the previous request, and the mock API answers 1–2 character queries in 280ms but longer ones in 45ms. So the response for "pa" landed after "payment" and replaced it. *Verified:* set the latency resolver so the old query is slow, type two queries and advance timers; the old results came back.
2. **Expanded note on the wrong incident.** `expanded` and `draftNote` were `useState` inside `IncidentRow`. FlashList reuses cell components, so that state belonged to the cell slot, not the incident. *Verified:* expand INC-001, type a note, then filter to P2; INC-002 showed up expanded with the note. The Jest FlashList mock keys cells by index, so it reproduces recycling.
3. **Constant jank.** `now` ticked every second inside the single context, and every row read that context through `useQueue()`. The context value was also a new object on every render, rows weren't memoized, and `renderItem` was recreated each time. Result: all rows re-rendered every second, and again on every bookmark or live alert. *Verified:* render-count test that wraps the real row.
4. **Bookmarks lost.** `toggleBookmark` read AsyncStorage, changed the list and wrote it back. Overlapping taps read the same old list, so the last write won. Separately, the slow initial `getItem` could resolve after early taps and overwrite them with stale data. *Verified:* gave mock storage 30–200ms of latency and tapped several rows.
5. **Returning to the app resets results.** The AppState effect had `[]` dependencies, so its `refresh()` kept the first render's `query` (`''`). *Verified:* search plus severity filter, then fire background → active; the list went back to unfiltered results.

**Found while auditing**

- Each foreground event called `alertFeed.subscribe` again and never unsubscribed, so listeners stacked up and the live counter went up 2×, 3× per alert.
- The AppState listener was never removed, the feed was never stopped, and nothing was cleaned up on unmount.
- Search promises had no cleanup or `.catch`: they set state after unmount, left rejections unhandled, and could leave `isLoading` stuck.
- `JSON.parse` in `toggleBookmark` had no guard, so corrupt stored data crashed every tap.
- Any search replaced the incident list wholesale. That rewound live alert counts and, with Part 2, would revert an in-flight optimistic acknowledge.

## 2. State architecture and render isolation

The single context now holds one zustand store per mounted screen, created with `createStore` and kept in a ref. That keeps tests isolated, and the context value never changes. Components subscribe to narrow slices with `useQueueStore(selector)`:

- **List:** gets visible **ids** through `useShallow(selectVisibleIds)`, so it only re-renders when the set or order of visible rows changes.
- **Rows:** each `IncidentRow` is `memo`'d, takes only `incidentId`, and selects `incidentsById[id]`, its own bookmark boolean, its own UI state and its own pending-ack flag. One bookmark, live alert or acknowledge re-renders exactly one row.
- **Row state:** expanded and draft live in `rowUi[id]`, keyed by incident id, so recycled cells can't inherit it.
- **Clock:** the 1s ticker is local state in a small `SyncStatus` component.
- **FlashList:** `renderItem` and `keyExtractor` are module-level constants.
- **Search merges:** when the result for an incident is unchanged, its existing object is reused, so memoized rows skip rendering after searches.

## 3. Async safety and optimistic updates

- **Search:** every search, whether from typing or a foreground refresh, goes through one runner. The runner aborts the previous `AbortController`, ignores aborted responses, and only clears `isLoading` for the newest request. The runner and query subscription live in one effect, and the query is read from the store, so there are no stale closures. Unmount aborts any in-flight request.
- **Lifecycle:** there is one feed subscription per mount. Background stops the feed; returning starts it again (`start()` does nothing if it's already running) and refreshes. Unmount removes the AppState listener, unsubscribes, and stops the feed once no listeners remain.
- **Bookmarks:** in-memory state is the source of truth. Writes go through a serialized writer that always saves the latest snapshot. Taps made before the stored list has loaded are recorded and applied on top of it, then saved.
- **Acknowledge:** guarded by `pendingAcks[id]`, so repeat taps send no second request, and the button is hidden once the row is ACK. The row flips to ACK immediately. On success the server status is applied only if the row is still ACK, so a newer live RESOLVED isn't overwritten. On failure only that incident rolls back, again only if it is still ACK, and `actionError` shows the dismissible `action-error-banner`. Search merges keep a pending ACK from being reverted by a server snapshot that is still OPEN.
- **Trade-off:** search results are authoritative for every field except `alertCount`, where the higher of local and server is kept. The mock server never records live-feed deltas, and without this every keystroke would visibly rewind alert counts. Against a real backend I would drop this rule.

## 4. AI usage note


I used Claude to audit the code and draft the refactor and tests. It found the closure/`[]`-dependency bug and the listener leaks quickly. Two of its first attempts needed correction, and both were caught by running the new tests against the original code:

- Its first bookmark tests passed on the buggy code. The mock AsyncStorage answers instantly and each tap was awaited, so the race never happened. I added realistic storage latency until the tests failed on the old implementation.

I also checked that every regression test fails on the original source and passes on the fix.
