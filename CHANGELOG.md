# Changelog

## 0.4.0 — 2026-12-26

### Added

- **A redesigned panel: an overview, then one screen per section.** The tab
  strip and status strip are replaced by an overview with UI and
  JS FPS, CPU, memory, session time, current screen and a row per section;
  Timeline, Network, Logs, Taps, Push, Performance, Screens, Startup, Storage
  and Settings each have their own screen with a back button.
- **Clear on one section.** Timeline, Network, Sockets, Logs and Taps have a
  **Clear** button while live that empties that list only. Timeline and Taps
  share one buffer, so clearing either also affects the other.
- **Open the request behind a timeline event.** A network event links to its
  request. Exported and saved events carry its `networkEntryId`.
- **Appearance setting.** System, Light or Dark for the panel and badge, kept
  until the app restarts. Hidden when the app forces a `ThemeProvider`.
- **More `Theme` tokens, all optional.** Existing custom themes keep their
  colours; see the README for the list.
- **The session is saved when the app goes to the background, and every 30
  seconds.** With `storage` set, the saved session now holds the timeline,
  performance samples, network metadata (no bodies or headers), screens,
  device and startup, under a size cap, so a crash or a kill leaves
  something to inspect. `reason` on `getPreviousSession()` says why it was
  saved: `background`, `checkpoint`, `fatal`, `stop` or `manual`. Sessions
  saved by 0.3.x still load. Only a synchronous adapter (MMKV) guarantees
  the background save; AsyncStorage may not finish it before the app is
  suspended.
- **Session replay: Pause becomes a scrubber over the session.** Drag a track
  or step between events, and the Timeline, Network, Logs, Taps, Push and
  Performance screens show the state at that moment, with requests still in
  flight marked `pending`. **Settings → Previous session** opens the saved
  session in the same scrubber, and the overview offers it after a crash, so
  the seconds before it can be scrubbed. A saved session has no bodies,
  headers or cURL and does not record a request still pending when the app
  died; a 0.3.x save shows the timeline only.
- **`onProblem` reports FPS drops, frozen frames, memory jumps and slow
  renders or taps to your code.** Set it on `InspectorRoot` or in
  `configure()` to forward them to an error tracker. Each problem has a
  `kind`, `severity`, `screen`, `message`, `timestamp`, `eventId` and an
  optional `cause`. It is delivered a moment after detection, at most once
  per `kind` and screen every 30 seconds. FPS drops, freezes and slow renders
  are not reported while the panel is open or just after a save.
  `slow-render` needs a development build. Keep a `default` branch for kinds
  added later. New exported type: `InspectorProblem`.
- **The Logs screen captures `console.log`, `info`, `debug`, `warn` and
  `error`.** Newest first, with a level filter, search, a detail view and
  copy. Warnings and errors are counted on the overview. Lines are redacted,
  cut to 2,000 characters and rate limited; the original console methods still
  run. Switch it off with `modules={{ logs: false }}`.
- **Saved sessions keep recent warn/error lines and log metadata.**
  `PersistedSession.logs` holds the last 200 lines: `warn` and `error` with
  their text (redacted, 300 characters), `log`, `info` and `debug` as level,
  time and screen only.
- **Network names GraphQL operations.** A GraphQL request is titled
  by its operation (`query GetCart`, `mutation Save +2` for a batch) instead
  of the endpoint path, with a **GraphQL** filter, search by operation name
  and a GraphQL section in the detail view. `NetworkLogEntry` has an optional
  `graphql` (`NetworkGraphqlInfo`, exported as a type): type, name, first
  field, operation count, `persisted`, `upload`, and the number of errors in
  the response. JSON `POST` bodies, batches, persisted queries, `GET`
  requests and, with native capture, multipart uploads are recognised.
- **A GraphQL response with `errors` counts as a failed request.** The
  Failed filter, the overview count and the status colour treat it like a 4xx,
  although the HTTP status is 200. A persisted-query miss is not an error, and
  a response over `maxBodyBytes` is not checked.
- **The timeline and saved sessions name GraphQL operations.** A GraphQL
  request shows on the timeline as `POST query GetCart`, as an error when the
  response carries `errors` (native capture; the JS capture learns the body
  too late for the timeline). The saved session keeps the operation (names
  and counts only, no query, variables or error text) and drops the query
  string of the saved URL.
- **Push screen and `trackPush` for notification debugging.** Report a
  notification from your handlers and the panel shows it as received, opened
  or dismissed, with title, body and data, redacted and bounded, plus one
  Timeline line. `initialTab="push"` opens it first. The README has recipes
  for React Native Firebase, Notifee and Expo.
- **Saved sessions keep push metadata without text.** `PersistedSession.pushes`
  holds the last 50: event, app state, source, screen, times, sizes and
  filtered data key names. Title, body, data values and the message id are
  never written.
- **Network shows WebSocket connections and frames.** A Sockets segment
  lists each connection with its state, counts and close code, and its frames
  newest first. Redacted and bounded; binary frames are kept by size only.
  Capture wraps `WebSocket.prototype.send` and `dispatchEvent` while
  `modules.network` is on, and adds open, close and error rows to the
  Timeline. New types: `SocketLogEntry`, `SocketFrame`.
- **Saved sessions keep socket metadata.** `PersistedSession.sockets` holds
  the last 20 connections: URL without its query, state, times, counts and
  close code. Frames are never saved.

### Changed

- **The panel opens on the overview by default.** `initialTab` defaulted to
  `timeline`; pass `initialTab="timeline"` to keep opening there (the overview
  is behind the back button). The new value `overview` is the default, and the
  earlier values work as before.
- **`getPreviousSession()` is non-null on most launches.** Every
  backgrounding saves, so a non-null value no longer means a crash: check
  `reason`.
- **Pause is at the top of every screen.** The **Live** pill freezes the
  session and goes live again; the switch in Settings does the same.
- **Clear session also deletes the saved session.** Saved sessions expire
  after seven days.
- **Saved events keep only scalar `data`.** Objects and arrays in an event's
  `data` are not written, and an `action` event keeps no `data` at all, so a
  payload never reaches the disk. A 0.3.x save is cleaned the same way when
  it is loaded.
- **`PerformanceSample` has an optional `screen`.** The screen that was
  active when the sample was taken, filled in on new samples and saved with
  them. The saved `reason` is typed as `PersistedSession['reason']`.
- **Readable muted text, monospace on both platforms, copy failure shown.**
  Dim text uses the muted colour (it failed contrast), code uses Menlo on iOS
  and the system monospace on Android (`Courier` is iOS-only), and a copy
  button says "Copy failed" when the clipboard refuses.

### Fixed

- **A failed storage edit or delete is reported.** When the adapter refused the
  write, the panel showed it as done. It now keeps the value and says it could
  not be saved or deleted, and a failed **Clear all** shows an alert.
- **Android: file uploads work while bodies are captured.** With native
  capture and `captureBodies` on (the default), the interceptor read the
  request body before it was sent, so multipart and raw file uploads failed
  with `Stream Closed` or `unexpected end of stream`. The body is now copied,
  up to `maxBodyBytes`, while OkHttp sends it.
- **Clear session keeps the device info.** It was missing from exports until
  the next start.
- **JS FPS and jank are measured across sample boundaries.** The frame that
  closed a one-second sample was dropped, so the gap between it and the next
  frame was never counted: a 300 ms stall right after a boundary showed as
  50 FPS with no jank, and a stall of a full second as FPS 0.
- **No false "Frozen frame" or FPS spike when the app returns from the
  background.** On iOS the JS frame loop kept spinning, thousands of times
  a second, once the app was no longer active (home screen, Control Center,
  app switcher). That poisoned the average FPS and, on return, reported the
  whole time away as a frozen frame. The loop now pauses until the app is
  active again.
- **No bogus "FPS drop 60 → N" after the app comes back.** The native UI
  FPS counter divided the few frames drawn after a return by the whole time
  away. It now counts only while the app is active and starts a fresh
  window on return, on iOS and Android. A real UI-thread hang while the app
  is active still shows as a low reading. Rebuild the app to pick this up.
- **Console messages, errors and URLs are scrubbed of tokens, credentials
  and fragments.** `console.error` / `console.warn` text, thrown error
  messages and URLs went onto the timeline and into the saved session as
  they were, so `Bearer …` text, a JWT, `password=…`, `user:pass@host` or
  `#access_token=…` leaked. They are now redacted, and a message is cut to
  2,000 characters. Free text can only be scrubbed on a best-effort basis:
  a secret in plain prose is not caught.
- **The likely cause of a slow render no longer lists the enclosing
  component's render.** When both finished in the same millisecond, the
  outer render counted as a cause of the inner one.
- **`Bearer …` text and JWTs in a body are redacted under any key.** Bodies,
  Redux actions, `trackAction` data and error data were redacted by key name
  only, so a token under an ordinary key such as `note` was shown.
- **The open panel uses less of the JS thread.** Every captured event
  rendered all the mounted rows of the Timeline, Network and Taps lists again.
  Now only new rows render.
- **iOS: a long non-Latin body no longer goes missing.** A body cut at
  `maxBodyBytes` in the middle of a character, common with Cyrillic text or
  emoji, was dropped whole. The incomplete character is now left out. Rebuild
  the app to pick this up.
- **Cut request bodies, multipart forms and JSON in URLs are redacted.** A
  JSON body the native layer cut at `maxBodyBytes` no longer parsed and was
  shown whole, so a `"password":"hun` cut in the middle of a value reached
  the panel. A `multipart/form-data` body was shown whole, with its secret
  fields and file contents. A JSON value in a query parameter
  (`?variables={"password":"…"}`) or a form field was not looked into, nor
  were GraphQL `variables` sent as a JSON string. All of these are now masked.
- **Timeline causes without a duration no longer print `(undefinedms)`.** A
  render or network row added through `getTimeline().add()` without
  `durationMs` is now named without one.
- **The cause card on Timeline names at most three causes.** After many
  requests in a row it listed every one and filled the screen. The rest are
  now summed up as "and N more".

## 0.3.1 — 2026-11-26

### Fixed

- **Action and error data are redacted.** Redux actions, `trackAction` data
  and `trackError` data went onto the timeline, into the saved session and
  into shared exports as-is, so a `token` or `password` in a payload leaked.
  They now go through the same redaction as network bodies.
- Android's back button closes an open request, event or storage key first,
  instead of the whole inspector.
- `getPreviousSession()` returns `null` for a saved session it cannot read
  (corrupt or from an unknown format) instead of a malformed object, and
  ignores a load that finishes after `configure()` swapped the storage.

### Changed

- Network rows show the request path (with its query) and the host on a
  second line. They used to show the full URL, which got cut off after the
  host, so every row from one API looked the same.
- A **Failed** filter on the Network tab, and a count of failed requests on
  the tab itself. A request that got no response now shows `ERR` instead of
  `···`, which looked like it was still pending.
- The search bar is hidden while a detail view is open.

## 0.3.0 — 2026-09-29

### Added

- **Request and response bodies** in the network log, with the panel showing
  them formatted and a cURL you can copy. Controlled by the new `network`
  prop on `InspectorRoot`: `{ captureBodies, maxBodyBytes, captureHeaders }`.
- **Request and response headers**, with `Authorization`, `Cookie` and the
  like replaced by `[redacted]`.
- **Frozen-frame detection.** A gap of 700 ms or more between frames is
  reported as an error on the timeline and costs the screen 20 points of its
  quality score.
- **New Architecture support.** The native module is now a TurboModule,
  generated from a codegen spec, on both platforms. The legacy bridge keeps
  working, so `react-native >= 0.72` is still supported; the New Architecture
  path needs 0.74 or newer.
- **Automatic tap capture in release builds.** Production React never calls
  `Profiler.onRender`, which is what reported the commit a tap was waiting
  for, so every auto-captured tap used to be dropped. Import the package at
  the top of your entry file (`import 'react-native-app-inspector';` in
  `index.js`) to get the exact measurement; otherwise a tap ends at the first
  frame presented after its work. Per-component render statistics still need
  the profiler and stay development-only.

### Fixed

- iOS request bodies are read before the upload starts. They were read after
  completion, by which point the stream was consumed, so the body was
  practically always empty.
- Android native network capture works again on recent React Native.
  `OkHttpClientProvider`'s private factory field was renamed when it was
  rewritten in Kotlin, so the interceptor silently fell back to the JS patch.
- Secrets are matched by exact key instead of substring. `pin` no longer
  redacts `shipping`, and `Access-Control-Allow-Credentials` is left alone.
- Secret query parameters are redacted in headers whose value is a URL
  (`Location`, `Content-Location`, `Referer`). A server echoing the request
  URL back leaked keys that had already been removed from the entry's `url`.
- `maxBodyBytes` reaches the native interceptors instead of being capped at a
  hardcoded 32 KB.
- The panel no longer uses React Native's deprecated `SafeAreaView`. It pads
  itself from the window insets reported by the native module, which also
  fixes the header sitting under the status bar on Android with edge-to-edge.
- A long value in a detail row — a request URL, say — wraps in the space left
  over instead of overflowing across its label.
- The FPS badge returns to its edge when the window is resized. After a
  rotation it could end up off-screen, taking the only way into the panel
  with it.

### Internal

- The example app runs React Native 0.87.1 with the New Architecture.
- CI compiles the module against React Native 0.74, 0.76, 0.81 and 0.87, on
  both architectures where the version still supports the legacy one.

## 0.2.2 — 2026-09-12

### Fixed

- iOS network capture no longer replaces the host's
  `RCTSetCustomNSURLSessionConfigurationProvider`. The interceptor now joins
  every default/ephemeral session's `protocolClasses` at load, so it also
  survives a host that registers its own provider (SSL pinning, proxies).
- iOS interceptor reuses one shared `NSURLSession` instead of creating one per
  request, and logs redirect hops with their 3xx status instead of delivering
  the redirect response twice to the client.
- Android: if the OkHttp client factory cannot be read reflectively on some
  React Native version, the native interceptor is left uninstalled (the host's
  factory is never replaced blindly) and JS falls back to the XHR patch via the
  new `networkCaptureAvailable` module constant.
- Android: memory (`Debug.getMemoryInfo`, a binder call) and CPU sampling moved
  off the main thread so the monitor no longer perturbs the UI FPS it measures.
- JS heap is now reported on Hermes (via `HermesInternal.getInstrumentedStats`);
  previously it was always empty because Hermes lacks `performance.memory`.

### Internal

- CI compiles the Android and iOS native modules against the example app.

## 0.2.1 — 2026-07-19

### Fixed

- Tap dedup no longer collapses two distinct taps landing within 32 ms of
  each other — only an auto-captured and an explicit begin of the same touch
  dedup (the explicit label wins, as before).
- `AppInspector.beginInteraction()` called without a touch timestamp (e.g.
  after an `await` inside a press handler) adopts the pending auto-captured
  tap instead of double-counting it, so one tap yields one measurement
  anchored at the actual touch.
- Simultaneous taps (two fingers, two buttons) are now tracked independently:
  the tap detector keys pending touches by `nativeEvent.identifier` instead
  of a single slot that dropped both.

### Added

- `modules.taps` flag — automatic tap capture is now switchable through the
  standard module flags like every other capture module. The
  `autoCaptureTaps` prop on `InspectorRoot` still works; either switch
  disables capture.

## 0.2.0 — 2026-07-13

### Breaking

- **`InspectorPanel` removed.** Wrap the app in `InspectorRoot` instead — it
  starts capture, shows the floating FPS badge and opens the full-screen
  panel on badge tap:

  ```tsx
  // before
  AppInspector.configure({ enabled: __DEV__ });
  // …AppInspector.start() in an effect, <InspectorPanel visible={open} />

  // after
  <InspectorRoot enabled={__DEV__}>
    <App />
  </InspectorRoot>
  ```

  For a custom trigger use `<InspectorModal visible onClose={…} />`
  (a sibling of `InspectorRoot`) with `badge={false}`.

### Added

- **`InspectorRoot`** — single-wrapper integration: config, capture
  lifecycle, badge, panel, root render profiling and (with `navigationRef`)
  automatic React Navigation tracking.
- **Full-screen inspector panel** (`InspectorModal`) with pill tabs, status
  strip, search, per-tab virtualized lists, and a Settings tab
  (pause / share / clear / badge toggle).
- **Draggable FPS badge** (`InspectorFpsBadge`) — live JS/UI FPS, CPU and
  memory; snaps to corners; tap opens the panel.
- **Native network capture** — NSURLProtocol on iOS, OkHttp interceptor on
  Android; falls back to the XHR patch when the native module is absent.
- **Automatic tap capture** (`InspectorTapBoundary`, on by default in
  `InspectorRoot`) — tap→response latency for every pressable with labels
  from `testID` / accessibility label / text; RAIL-coded **Taps** tab with
  avg / worst / slow counts.
- **Storage tab** — browse, search, edit, delete and clear AsyncStorage /
  MMKV / any custom store; `asyncStorageAdapter`, `mmkvAdapter` and the
  `storages` config/prop; auto-derived from `storage` when it exposes
  `getAllKeys`.
- Copy-as-cURL and copy buttons throughout (`clipboard` adapter, with a core
  `Clipboard` fallback).
- `useInspectorState(active?)` — optional flag to pause the subscription.

### Fixed

- Inspector UI rendered inside the profiled subtree no longer feeds its own
  re-renders back into the render stats ("Maximum update depth exceeded");
  the badge subscribes only to the latest performance sample.
- Network tab shows rounded durations for natively captured requests.
- Podspec `:tag` now matches the `v`-prefixed release tags.

## 0.1.0 — 2026-07-01

Initial release: performance timeline with cause correlation, slow-screen
detector (0–100 score), native FPS/CPU/RSS metrics, automatic fetch/XHR and
error capture, React Navigation tracker, Redux middleware, session
persistence and JSON/share-sheet export.
