# react-native-app-inspector

[![CI](https://github.com/phaelor/react-native-app-inspector/actions/workflows/ci.yml/badge.svg)](https://github.com/phaelor/react-native-app-inspector/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/react-native-app-inspector.svg)](https://www.npmjs.com/package/react-native-app-inspector)
[![license](https://img.shields.io/npm/l/react-native-app-inspector.svg)](./LICENSE)

> On-device performance & debug panel for React Native — **no Metro, no USB, no
> computer.** One wrapper component, zero dependencies.

Ship it inside your QA / staging build. When a tester hits jank on a release
build three timezones away, they open the panel on the phone, see **what's slow
and why**, and share the session as JSON.

<div align="center">
<img src="docs/demo.gif" width="320" alt="Inspector demo">
</div>

## Install

```sh
npm install react-native-app-inspector
cd ios && pod install        # native FPS/CPU/RSS + network capture (optional)
```

`react` and `react-native` are the only peer deps (`react-native >= 0.72`).
The native module autolinks; without a rebuild everything still works in JS —
you just lose the native metrics.

It is a **TurboModule** on the New Architecture and a normal native module on
the legacy bridge, so it works either way with no configuration. The New
Architecture path needs `react-native >= 0.74`.

## Quick start

```tsx
import { InspectorRoot } from 'react-native-app-inspector';

export default function Root() {
  return (
    <InspectorRoot enabled={__DEV__}>
      <App />
    </InspectorRoot>
  );
}
```

That's the whole integration. Capture starts, a draggable **FPS / CPU / MB
badge** floats over the app, and tapping it opens the panel.

## What you get

| | | |
|:---:|:---:|:---:|
| <img src="docs/screenshots/ios-timeline.png" width="240" alt="Timeline tab"><br><sub><b>Timeline</b> — everything in one log,<br>with cause correlation</sub> | <img src="docs/screenshots/ios-network.png" width="240" alt="Network tab"><br><sub><b>Network</b> — every request,<br>captured natively</sub> | <img src="docs/screenshots/ios-taps.png" width="240" alt="Taps tab"><br><sub><b>Taps</b> — tap→response latency,<br>auto-captured</sub> |
| <img src="docs/screenshots/ios-perf.png" width="240" alt="Perf tab"><br><sub><b>Perf</b> — JS/UI FPS, CPU, memory,<br>renders</sub> | <img src="docs/screenshots/ios-screens.png" width="240" alt="Screens tab"><br><sub><b>Screens</b> — every screen scored<br>0–100, with its problems</sub> | <img src="docs/screenshots/ios-storage.png" width="240" alt="Storage tab"><br><sub><b>Storage</b> — browse & edit<br>AsyncStorage / MMKV</sub> |

| Tab | What it shows |
|---|---|
| **Timeline** | Time-ordered log of actions, navigation, renders, network, FPS drops, memory and errors. Tap an FPS drop → **cause correlation** tells you what likely caused it. |
| **Network** | Every request with method, status, duration, **bodies and headers**, and a copyable cURL. Captured **natively** (NSURLProtocol / OkHttp interceptor) when the native module is installed, XHR patch otherwise. Secrets are [redacted](#network-capture). |
| **Logs** | Every `console.log` / `info` / `debug` / `warn` / `error`, newest first, with level filter and search. Tap a line for the full message and a copy button. Warnings and errors count on the tab. |
| **Taps** | Tap→response latency for **every pressable**, automatically — labels from `testID` / text, timing from the native touch timestamp to the next presented frame. RAIL-coded: <100 ms good, >300 ms sluggish. |
| **Perf** | Live JS & UI-thread FPS, CPU, RSS memory, JS heap, jank — plus per-component render stats (count, avg, worst) in development builds. |
| **Screens** | Per-screen score **0–100** with the concrete problems: slow load, FPS drops, slow renders (development builds), memory growth, slow requests, slow taps. |
| **Storage** | Key/value browser for AsyncStorage / MMKV / anything: search, pretty-printed JSON, edit, delete, clear. |
| **Startup** | Time-to-interactive and custom marks (`AppInspector.mark('cache-ready')`). |
| **Settings** | Pause live updates, open the previous session, share the session (native share sheet), clear, hide the badge. |

Everything above is captured automatically — network, errors (`console.error`
/ uncaught), FPS/CPU/memory, renders, taps. You only add calls for what the
library can't see: custom actions and non-React-Navigation screen changes.

## Configuration

All props are optional:

```tsx
<InspectorRoot
  enabled={__DEV__}            // false → children render untouched, zero overhead
  navigationRef={navRef}       // React Navigation ref → automatic screen tracking
  storage={AsyncStorage}       // save the session → readable after a crash/relaunch
  storages={[mmkvAdapter(kv)]} // extra stores for the Storage tab
  badge={true}                 // floating FPS badge (drag to any corner)
  badgeCorner="bottom-left"
  initialTab="timeline"
  autoCaptureTaps={true}
  profileRoot={true}           // root render profiler (id "App")
  modules={{ network: true, errors: true, logs: true, performance: true, slowScreens: true }}
  network={{ captureBodies: true, maxBodyBytes: 32768, captureHeaders: true }}
  maxEntries={500}             // ring-buffer size per feed
  onProblem={report}           // FPS drops, freezes, memory jumps, slow renders and taps
/>
```

## Network capture

Requests are captured with their bodies and headers, so the panel shows what
actually went over the wire — and a cURL you can copy straight into a terminal.

```tsx
<InspectorRoot
  network={{
    captureBodies: true,       // request + response bodies
    maxBodyBytes: 32768,       // larger bodies are truncated
    captureHeaders: true,      // request + response headers
  }}>
```

<div align="center">
<img src="docs/screenshots/ios-network-detail.png" width="260" alt="A captured request with its secrets redacted">
</div>

**Secrets are replaced with `[redacted]`** before anything is stored, so they
never reach the panel, the export or a persisted session:

- header, body and query keys that name a secret — `password`, `token`,
  `apiKey`, `authorization`, `cookie`, `signature`, `privateKey` and their
  common variants, matched case- and separator-insensitively;
- query parameters inside headers whose value is a URL (`Location`,
  `Referer`), which servers often echo back complete with the key you sent;
- the same keys inside a JSON body the native layer cut at `maxBodyBytes`,
  inside the parts of a `multipart/form-data` body (file contents are shown
  as `[file]`), inside JSON in a query parameter or form field such as
  `variables=`, and inside GraphQL `variables` sent as a JSON string.
  A value written into the query text itself (`login(password: "…")`) is not
  masked in the Network tab: pass secrets as variables.

> **It is still your real traffic.** Anything not on that list — order
> contents, e-mail addresses, whatever your API returns — is shown in full to
> whoever holds the phone. That is the point of the tool, and the reason to
> gate it behind `enabled={__DEV__}` or a staging-only flag rather than
> shipping it to users. Set `network={{ captureBodies: false, captureHeaders:
> false }}` if even that is too much.

### GraphQL

A request that carries a GraphQL operation is titled by it in the Network
tab (`query GetCart`, `mutation Save +2` for a batch of three), with the
endpoint below and a **GraphQL** filter. The detail view has a GraphQL
section: operation, first field, number of operations, errors and the first
error message. Nothing to configure; it needs `captureBodies`.

A GraphQL server answers `200` with an `errors` array, so a response with
errors counts as **failed**: it shows in the Failed filter, in the tab count
and in red. A persisted-query miss (`PersistedQueryNotFound` or
`PersistedQueryNotSupported`), which the client answers by sending the query
again, is not an error. A response larger than `maxBodyBytes` is cut and not
checked for errors.

Recognised: a JSON `POST` with a `query` (and `operationName`), a batch (an
array of those), a persisted query sent by hash without its text (shown as
`persisted GetCart`, the hash is shown as 8 characters), a `GET` with a
`query` or `extensions` parameter, and, with native capture, a multipart file
upload (`operations` + `map`). A `query` field that is not a GraphQL
document, like a search term, is not an operation. A request body larger
than `maxBodyBytes` is not recognised, and the JS capture cannot see inside a
`FormData` body, so an upload is only marked when native capture is on. On
iOS that also takes a captured part that is valid UTF-8: a photo within the
first `maxBodyBytes` hides the whole body, and the request keeps its path as
the title.

## Console logs

With `modules.logs` on (the default) the five `console` methods are wrapped and
every call is kept in the Logs tab, in the same order and with the arguments
formatted the way a console would. The original method still runs, so Metro
and the device log are unchanged. While `modules.errors` is on, `warn` and
`error` also go on the Timeline.

- **Bounded.** A message is cut to 2,000 characters and the feed keeps the last
  500 lines (`maxEntries` applies). More than 500 lines in a second are
  dropped, and one row says how many.
- **Redacted.** Tokens, credentials and secret-looking keys are removed before
  a line is stored. Free text cannot be reliably redacted: a secret written in
  plain prose goes through, so keep the inspector to QA and staging builds.
- **Saved with the session** (when `storage` is set): the last 200 lines. `warn`
  and `error` keep their text (redacted, 300 characters); `log`, `info` and
  `debug` keep only the level, time and screen, never the text.
- **Off:** `modules={{ logs: false }}` stops the Logs capture. `console.warn`
  and `console.error` stay wrapped while `modules.errors` is on, for the
  Timeline.

## Release builds

The panel is meant for QA and staging builds, which are usually release
builds, so it keeps working there — with one gap.

Put the import first in your entry file:

```js
// index.js — before anything that pulls in React
import 'react-native-app-inspector';
import { AppRegistry } from 'react-native';
```

React only reports render commits to a profiler in development. In a release
build the library gets that signal another way, and it has to be in place
before React itself loads — hence the import position. Without it, tap timing
falls back to measuring up to the next presented frame: close, but less exact.

| In a release build | |
|---|---|
| Network, errors, actions, navigation, storage, export | work |
| FPS, CPU, memory, JS heap, frozen frames, startup marks | work |
| Tap → response latency, automatic | works |
| Per-component render stats, slow-render events | **development only** |
| `onProblem`: `fps-drop`, `frozen-frame`, `memory-jump`, `slow-interaction` | work |
| `onProblem`: `slow-render` | **development only** |

Render statistics need React's profiler timings, which production React does
not produce at all.

## Recipes

<details>
<summary><b>React Navigation — automatic screen tracking</b></summary>

```tsx
const navRef = useNavigationContainerRef();

<InspectorRoot enabled={__DEV__} navigationRef={navRef}>
  <NavigationContainer ref={navRef}>{/* … */}</NavigationContainer>
</InspectorRoot>;
```

Every screen change is logged, timed and profiled. Without React Navigation,
call `AppInspector.trackNavigation('Checkout')` yourself or wrap screens in
`<InspectorScreen name="Checkout">`.
</details>

<details>
<summary><b>Storage tab — AsyncStorage, MMKV, custom stores</b></summary>

```tsx
import { asyncStorageAdapter, mmkvAdapter } from 'react-native-app-inspector';

<InspectorRoot
  storages={[asyncStorageAdapter(AsyncStorage), mmkvAdapter(new MMKV())]}>
```

Passing `storage={AsyncStorage}` alone already enables the tab for it. Any
object with `{ name, getAllKeys, get, set, remove }` works as a custom store.
</details>

<details>
<summary><b>Manual tracking — actions, Redux, network</b></summary>

```ts
AppInspector.trackAction('add_to_cart', { sku: 'A-123' });
AppInspector.trackNetwork({ method: 'POST', url: '/orders', status: 201, durationMs: 840 });

// Redux — log every dispatch:
applyMiddleware(AppInspector.getActionLogger().middleware());

// Time a custom interaction (auto tap capture handles normal presses):
const done = AppInspector.beginInteraction('Checkout');
await submitOrder();
done();
```
</details>

<details>
<summary><b>Profiling one component</b></summary>

```tsx
<InspectorProfiler id="ProductList">
  <ProductList />
</InspectorProfiler>
```

Its commit count / avg / worst render times show up under Perf → Renders.
In a release build there are no such timings — see
[Release builds](#release-builds).
</details>

<details>
<summary><b>Exporting a session programmatically</b></summary>

```ts
import { exportLogs, shareLogs } from 'react-native-app-inspector';

const json = exportLogs(); // full snapshot as a JSON string
await shareLogs();         // native share sheet (also in the Settings tab)
```

`AppInspector.getPreviousSession()` returns the persisted previous session
(set `storage` to enable) — see below.
</details>

<details>
<summary><b>Previous session — after a crash or a relaunch</b></summary>

With `storage` set, the session is saved whenever the app leaves the
foreground, on a fatal JS error, on `stop()`, on `AppInspector.persist()`, and
about every 30 seconds while something changes (if only FPS samples changed,
at most every two minutes). `getPreviousSession()` returns the one saved by the
previous launch:

```ts
const previous = AppInspector.getPreviousSession();
previous?.reason;   // 'background' | 'checkpoint' | 'fatal' | 'stop' | 'manual'
previous?.savedAt;
previous?.events;   // timeline
previous?.performance; previous?.network; previous?.screens;
previous?.logs;     // last 200 console lines, text only for warn / error
previous?.device; previous?.startup;
```

- **It is no longer only a crash report.** Every backgrounding saves, so it is
  non-null on most launches. Check `reason`: `fatal` is a JS crash,
  `checkpoint` means the app died between saves (a native crash or a kill by
  the OS), `background` means it was last seen leaving the foreground. A save
  from 0.3.x has `events` only and no `reason`.
- **Network entries keep metadata only** — id, method, URL, status, start and
  duration. Bodies and headers are never written. Query values of secret keys,
  userinfo and fragments are removed from URLs.
  A GraphQL entry also keeps its operation (type, name, first field, counts
  and the error count and code) but never the query, variables, hash or error
  text, and its URL loses the query string. The timeline names the operation
  too.
- **Free text cannot be reliably redacted.** Tokens and passwords in console
  messages and error text are scrubbed on a best-effort basis; a secret
  written in plain prose goes through. Action payloads are not saved.
- **Size is capped** (about 500 KB of JSON, the newest entries win), so the
  value stays far below the 6 MB AsyncStorage quota of older Android
  versions. Keep the inspector on a dedicated storage instance rather than
  your app's own, so nothing else competes for that quota.
- **Saves expire after seven days** and are deleted when found.
- **Logging out:** `AppInspector.clear()` also deletes the saved session. Call
  it when the user signs out. Setting `enabled={false}` does not remove an
  earlier save.
- **Background saves are only guaranteed with a synchronous adapter** (MMKV,
  a dedicated instance). `AsyncStorage` accepts the write but may not finish
  it before the OS suspends the app, so treat the last background save as
  best-effort there; the 30-second checkpoint bounds what can be lost. MMKV
  needs a small wrapper, and `kv.set` must run before anything is awaited:

  ```ts
  const kv = new MMKV({ id: 'app-inspector' });
  const storage = {
    getItem: async (key: string) => kv.getString(key) ?? null,
    setItem: async (key: string, value: string) => { kv.set(key, value); },
    removeItem: async (key: string) => { kv.delete(key); },
  };
  ```

- Reading the previous session never replays it into the live timeline or
  triggers your callbacks.
</details>

<details>
<summary><b>Replay — scrub the session, or open the previous one</b></summary>

**Pause** in the panel header freezes the session and turns the status card
into a scrubber: drag along the track, or use the ‹ › buttons to jump between
events. The Timeline, Network, Logs, Taps and Perf tabs show the state at that
moment — the events and requests so far, the latest FPS and memory sample
before it, requests still in flight as `pending`. **Go live** returns. The
ticks on the track mark crashes, problems and screen changes; tapping near
one snaps to it.

With `storage` set, **Settings → Previous session** opens the session saved
by the last launch in the same scrubber, and the Timeline offers it in a
banner when that session ended in a crash. It reads the saved session only:
nothing is replayed into the live timeline, and the live session keeps
recording underneath.

A saved session holds the timeline, performance samples, network metadata,
screens, device and startup, as described under Previous session above.
Bodies, headers and cURL are not saved, and a request still pending when the
app died is not recorded, so the last seconds show finished requests only. A
session saved by 0.3.x has the timeline only; the other tabs say so. A saved
session ends at its last save, so a native crash or a kill after that is not
in it. **Clear session** deletes it.
</details>

<details>
<summary><b>Forward problems to an error tracker</b></summary>

```tsx
<InspectorRoot
  enabled={__DEV__ || isStaging}
  onProblem={(problem) => {
    switch (problem.kind) {
      case 'fps-drop':
      case 'frozen-frame':
      case 'memory-jump':
      case 'slow-render':
      case 'slow-interaction':
        Sentry.captureMessage(`${problem.kind} on ${problem.screen ?? 'unknown'}`, {
          level: problem.severity === 'error' ? 'error' : 'warning',
          extra: { ...problem },
        });
        break;
      default:
        break; // kinds added in a later release
    }
  }}
>
  <App />
</InspectorRoot>
```

| `kind` | Fields | Release build |
|---|---|---|
| `fps-drop` | `fromFps`, `toFps` | yes |
| `frozen-frame` | `durationMs` | yes |
| `memory-jump` | `beforeMb`, `afterMb` (growth only) | yes |
| `slow-render` | `profilerId`, `durationMs` | development only |
| `slow-interaction` | `latencyMs` | yes |

Every problem also has `severity` (`warn` or `error`), `message`, `screen`,
`timestamp`, `eventId` and, when a slow render, a navigation or a memory jump
came just before it, `cause`. A problem is whatever the Timeline already
marks `warn` or `error`, so the thresholds are the ones you see in the panel.

- The handler is called a moment after detection (about 250 ms), never inside
  a render, and an exception it throws is caught. The inspector adds one
  `onProblem handler threw` row to the Timeline once per start or Clear, not
  one per call.
- At most one problem per `kind` and `screen` is delivered every 30 seconds; a
  higher severity gets through. This is a sample, not a count: do not use it
  to measure how often something happens.
- An FPS drop within 2 seconds of another problem is dropped: it is the same
  incident.
- FPS drops, freezes and slow renders are not reported while the panel is
  open, for 2 seconds after it closes, or right after the inspector saves the
  session: that work is the inspector's own.
- `message` is fixed text, but its wording can change between releases. Group
  by `kind` and `screen`, not by `message`. Keep a `default` branch.
- Nothing is stored, and a session saved by an earlier launch never triggers
  it.
</details>

<details>
<summary><b>Custom UI instead of the badge</b></summary>

```tsx
<InspectorRoot badge={false} /* … */>
  <App />
</InspectorRoot>
```

Then render `<InspectorModal visible={open} onClose={…} />` from your own
trigger (shake, hidden multi-tap, dev menu). `useInspectorState()` gives you
the live state for fully custom UIs.

> Prefer rendering it **as a sibling of `InspectorRoot`** — inside the
> profiled subtree, commits containing the open panel are excluded from the
> render stats.
</details>

## Example app

[`example/`](example) is a Todo app wired for inspection — real network,
actions, renders and taps to look at:

```sh
cd example && npm install && npm run ios   # or npm run android
```

## Development

```sh
npm run typecheck && npm run lint && npm test
```

<details>
<summary>Project structure</summary>

```
src/
  core/        controller, observable store, shared types (no react-native)
  modules/     timeline, performance, screens, render, startup, network,
               actions, errors, interactions, taps, navigation, storage,
               persistence, deviceInfo
  native/      bridge to the iOS/Android native module
  ui/          badge, modal, tabs
  export/      snapshot + serialization
ios/ android/  native metrics + network capture
```
</details>

## License

MIT © [phaelor](https://github.com/phaelor)
