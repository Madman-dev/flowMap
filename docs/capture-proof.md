# Capture proof

What the recorder can and cannot observe on React 19.2.4, settled by the Task 1 tests before any interface is built. Spec risks 1, 2, 3, 4 and 6 are covered below; 5 and 7 are outside the recorder's control.

Evidence comes from the end-to-end tests (`tests/e2e/*.spec.ts`), which run Chromium with the built extension against the fixture site (`fixtures/react-app`: Vite dev server on 5173, production build on 4173). The probe tests write what they observed to `test-results/capture-proof.json`; the values quoted here are from that file (run of 2026-12-16).

## Summary for the panel

| Question | Answer |
|---|---|
| Is a handler location available? | Yes on the development build: `action.react.location`, taken from `fiber._debugStack` (`_debugSource` was absent on every fiber probed), `original: false`. On the fixture's production build it is `null`. |
| Which file and line does it point to? | The JSX line where the handler was attached, e.g. `<Button testid="add-ok" onClick={handleAddToCart}>` in `ProductCard.tsx` (line 97). The position is in the served (transformed) module and must go through its source map. |
| Are state variable names known? | No. State changes carry the hook's position (`index`) among the component's stateful hooks. |
| Is the handler name known? | For named handlers (`handleAddToCart`). Inline arrows give `name: null`; the request's `stack` names the function that sent it (`addFailing`). |
| Do events after an `await` carry the action id? | Requests and responses: yes (a request sent after `await fetch()` and `await res.json()` carried it; a response always carries its request's id). Errors after an `await`: not reliably; the only one observed, the `add-fail` unhandled rejection, arrived with `actionId: null`. React state and redraw events committed after an `await`: not reliably; the one observed (`add-ok`, `"Added"`) arrived with `actionId: null`. A state change made in an XHR `onload` callback did carry the id, but timing decides that. Treat `actionId: null` as "probably related". |
| Does the recorder coexist with React DevTools? | With a DevTools-like test hook (`fixtures/fake-devtools`), yes, installed before or after the recorder: neither blocked the other, the fake still counted commits (3 after `add-ok`) and the recorder still captured state and redraws. Not yet checked with the real React DevTools extension. |

## Risk 1: handler and component location on React 19

**Tried.** For the element that owns the handler, read `fiber._debugSource` first, then `fiber._debugStack`. The probe also dumped what React keeps on the clicked button's fiber and on its owner.

**Observed on React 19.2.4 (development build).**

- `_debugSource` is absent on both fibers probed (`hasDebugSource: false`), and the recorder never received one.
- `_debugStack` is an `Error` created when the JSX element was created (`"Error: react-stack-top-frame"`). Its first frame is React's `jsxDEV` in `node_modules/.vite/deps/react_jsx-dev-runtime.js`; the second is the component function that wrote the JSX:
  - on the host `<button>` fiber: `at Button (http://localhost:5173/src/Button.tsx:4:25)`;
  - on its owner (the `Button` component fiber): `at ProductCard (http://localhost:5173/src/ProductCard.tsx:124:20)`.
- `_debugTask` and `_debugOwner` are also present.

The host fiber's stack only says where `<button>` is written inside `Button`, which is not useful. The recorder therefore walks up from the host fiber to the **outermost fiber whose props hold the very same handler function** (here the `Button` element, created in `ProductCard` with `onClick={handleAddToCart}`) and reads the first frame of its `_debugStack` that is outside React, `node_modules` and the extension. Result for `add-ok`:

```json
{ "url": "http://localhost:5173/src/ProductCard.tsx", "line": 124, "column": 20, "original": false }
```

Resolving that through the inline source map Vite serves with `/src/ProductCard.tsx` (checked with `@jridgewell/trace-mapping`) gives `ProductCard.tsx` line 97, the line `<Button testid="add-ok" onClick={handleAddToCart}>Add to cart</Button>`.

The recorder reads `_debugStack.stack` with `Error.prepareStackTrace` temporarily unset, so it gets V8's default format no matter what the page installed.

**Production build (4173).** `_debugStack` does not exist; `location` is `null`. Component and handler names are minified (`component: "m"`, `componentPath: ["m", "g", "_"]`, handler name `"i"`).

**What the panel can rely on.**

- `location` is either `null` or `{ url, line, column, original }`. With React 19 it is always `original: false`: a position in the module the browser loaded. `line` and `column` are V8's, both 1-based; `@jridgewell/trace-mapping`'s `originalPositionFor` wants a 1-based line and a **0-based** column (`column - 1`).
- `original: true` (from `_debugSource`) is expected only on React 18 and older; that was not tested.
- The same applies to stacks in `request.stack` and `error.stack`: positions in served modules, URLs possibly with Vite's `?t=…` or `?v=…` query.
- On production builds, show the component and handler only as "names were shortened"; do not present minified names as real names.

## Risk 2: state variable names

**Tried.** Diff the stateful hooks (`queue !== null`) of each re-rendered component against its alternate, by identity.

**Observed.** For `add-ok`, `ProductCard` produced `{ index: 0, before: "2 items", after: "3 items" }` (its first `useState`, `cartItems`) and then `{ index: 1, before: '""', after: '"Added"' }` (its second, `message`). Nothing at run time maps index 0 to the name `cartItems`. State is also captured on the production build (component names minified).

**What the panel can rely on.** `component`, `componentPath` (the component itself first, then up to two owners) and, per change, `index` plus `before`/`after` previews. No variable names: write "ProductCard: 2 items → 3 items". Recovering names from source maps stays a stretch goal.

## Risk 3: anonymous handlers

**Tried.** `add-fail` uses `onClick={() => addFailing(81)}`.

**Observed.** JavaScript names an arrow written as a JSX prop after the prop (`onClick`), so the recorder treats a name equal to the prop, or empty, as anonymous: `handler: { prop: "onClick", name: null }`. The request it sends carries a stack whose first page frames are `addFailing`, then `onClick` (the arrow), then React's own dispatch frames (`executeDispatch`, `runWithFiberInDEV`, `processDispatchQueue`, …). For named handlers the request stack starts with the handler itself (`handleAddToCart`).

**What the panel can rely on.** `handler.name` is a real function name or `null`. When it is `null`, the first frame of `parseStack(request.stack)` that is not React or `node_modules` usually names the function that did the work (it did for `add-fail`); a request sent from an anonymous function has no such name. React's internal frames are in the stacks and must be filtered (URLs under `node_modules`, `react-dom`).

## Risk 4: cause across waiting

**Tried.** The current action is set by the capture-phase action listener and re-entered whenever a request that belongs to an action settles: the `fetch` promise, every `Response` body-read promise, and XHR `readystatechange`/`load`/`error`/`abort`/`timeout` (capture listeners on the request, so they run before the page's own handlers). It is cleared in the next task (a message on the recorder's own `MessageChannel`). Timers, `queueMicrotask` and message channels are not wrapped.

**Observed** (`add-ok`, `chain`, `add-fail`, `xhr`, `later`):

| Event | actionId |
|---|---|
| request sent inside the handler | the action |
| state + redraw of the first commit (React flushes it in the click's task) | the action |
| response | the action (always the request's) |
| a second request after `await fetch()` and `await res.json()` (`chain`) | the action |
| `uncaught` error thrown in the handler, `console.error` in the handler | the action |
| state + redraw after `await res.json()` (`setMessage('Added')`) | `null` |
| state after `setMessage('Loaded')` in an XHR `onload` | the action (in every run so far, but not guaranteed) |
| unhandled rejection after `await res.json()` (`add-fail`) | `null` |
| request from `setTimeout(…, 3000)` (`later`) | `null` |

Order for `add-ok`: `page, action, request, state, redraw, response, state, redraw`.

React commits updates made outside its own event handlers in a scheduler task of its own; whether that task runs before or after the recorder's clearing message is not under the recorder's control. Browsers fire unhandled-rejection events in a later task (HTML spec), which matches the `null` observed for `add-fail`.

**What the panel can rely on.** An event with the action's id belongs to that action for certain. Requests sent and responses received after an `await` carried the id in every observed case. React `state`/`redraw` events and errors that follow an `await` may arrive with `actionId: null` (the observed rejection did); place them by timing and mark them "probably related". A `response` always carries its request's `actionId`, so it can always be joined to its request's story through `requestId`.

## Risk 6: sharing React's hook

**Tried (the plan's recommended mechanism, unchanged).**

- If no `__REACT_DEVTOOLS_GLOBAL_HOOK__` exists at `document_start`, the recorder defines a get/set accessor for it on `Window.prototype`, not on `window`. The getter returns the recorder's minimal hook (`supportsFiber`, `renderers`, `inject`, `onCommitFiberRoot`, `onCommitFiberUnmount`, `onPostCommitFiberRoot`, `checkDCE`); the setter adopts an assigned hook.
- React DevTools (and the fake) install only when `window.hasOwnProperty('__REACT_DEVTOOLS_GLOBAL_HOOK__')` is false, which the prototype accessor does not change. Their own property then shadows the accessor.
- At each check point (the first DOM mutation, `DOMContentLoaded`, start of recording) the active hook is compared with the recorder's. Another hook is wrapped once: its `inject` and `onCommitFiberRoot` call the original first, always, then notify the recorder; its existing `renderers` are read. The first-mutation check runs before any parser-inserted script, because the parser performs a microtask checkpoint before running a script.

**Test setup.** `fixtures/fake-devtools` copies React DevTools' install rule and defines a non-writable, non-configurable own property. Chrome does **not** run `document_start` scripts of two extensions in `--load-extension` order: it runs them in extension-id order (observed: the fake ran first whichever order it was listed in). Unpacked extension ids are a hash of the folder path, so the harness copies the fake into `test-results/extensions/fake-devtools-{before,after}-N/`, picking a folder whose id sorts before or after the recorder's. The `hook-sharing` test asserts which one really ran first (the recorder's prototype accessor exists only in the "after" case).

**Observed.** All three cases pass: no other hook, fake installed before the recorder, fake installed after it.

| | fake installed | active hook is the fake | fake commits after `add-ok` | renderers in the fake | recorder's accessor on `Window.prototype` |
|---|---|---|---|---|---|
| before | `installed` (never `blocked`) | yes | 3 | 1 | no |
| after | `installed` (never `blocked`) | yes | 3 | 1 | yes |

In all three cases the recorder still captured the `add-ok` state changes, redraws and the clicked component. With the Vite fixture, `react-refresh` also wraps whichever hook is active (`inject`, `onCommitFiberRoot`); chaining works because every wrapper calls the previous function.

**What the panel can rely on.** Component, state and redraw steps worked with no other hook and with the test hook installed in either order, and the test hook kept receiving commits (the wrappers always call the original first). Not yet checked against the real React DevTools extension (owner's manual check after the tasks).

Expected side effect (not tested): because a hook exists, React's development build should no longer print its "Download the React DevTools" console hint on pages where DevTools is not installed.

## Contract notes for Tasks 2 and 3

The shared contract in `src/shared/events.ts` is unchanged. These are the details the types leave open, as implemented:

- **`page`** is always the first event of a recording. After a reload with the panel open, the recorder records from `document_start` and holds events until a `control` message confirms (discarding them after 5000 ms otherwise); the `page` event is sent once React has registered, the document has finished loading, or 3000 ms after confirmation, so its `react` field is filled in on the fixture's pages. A page whose React loads only after `load` would report `react: null` in that case (not tested).
- **Pause** (`{ type: 'pause', paused: true }`) stops recording in the page (the relay posts `control` off and clears the flag); resuming starts a new recording, which begins with a new `page` event.
- **Clicking a submit button** produces a `click` action and then a `submit` action in the same task; the request carries the `submit` action's id. The engine will see a short `click` story before the `submit` story unless it merges them.
- **`action.label`**: `aria-label`, else the element's text (40 characters); for `input`/`select`/`textarea` the text of its `<label>`; an input's `value` is used only for button-like inputs (`button`, `submit`, `reset`) so typed passwords never become labels; then `placeholder`, `name`, `<tag>`. For a click, the element is the nearest button-like ancestor of the target.
- **`action.react`** is `null` on pages without React and for elements outside React. `component`/`componentPath` start at the nearest component above the element that owns the handler (or above the clicked element when no handler is found).
- **`navigation.from`/`to`** are absolute URLs (`http://localhost:5173/products/82`), not paths.
- **`redraw.components`** has one entry per component that rendered in the commit (mounted ones included), in tree order, so names repeat (`Button` ×12); `mounted` is the subset that mounted. A commit in which no component rendered emits no `redraw`.
- **`state`** is emitted per component per commit, before that commit's `redraw`.
- **Bodies.** Request: JSON-looking strings are `json`, strings with a form content type and `URLSearchParams` are `form` (URL-encoded text), `FormData` is `form` with `text` = JSON array of `[key, value]` pairs where a file is `[name, size]`; `Blob`/`ArrayBuffer`/typed arrays are skipped `binary`, `ReadableStream` skipped `stream`, a `Request` object's own body skipped `unreadable`. Response: as in the plan, plus a text body still arriving after 10 s is given up as `stream`. `size` is the byte count read, or `content-length` when skipped for size; for request strings it is the character count.
- **Headers** are plain objects with lowercase names, unmasked (masking is the panel's job).
- **Recording never changes the request.** The recorder reads the page's `fetch`/XHR arguments without running page code or consuming anything, so some fields can be unknown:
  - `fetch` headers are read only from a `Headers` object, an array of pairs or a plain object; any other iterable (a `Map` iterator, a generator) is passed through untouched and recorded as no headers. Header values that are not strings, numbers or booleans are recorded as `"[unreadable]"`.
  - An `init` property defined by a getter is not read: `method` becomes `"UNKNOWN"`, `body` is skipped `unreadable`, `headers` are recorded as none.
  - The URL is read only from a string, a `URL` or a `Request` (using the browser's own getters, never a subclass's); any other input gives `url: ""`.
  - XHR: `open` with a non-string method gives `"UNKNOWN"`, with a non-string, non-`URL` URL gives `""`; a header with a non-string name is not recorded.
- **`error.message`** for `console` errors is the arguments joined by spaces, objects summarised by `preview()`; `stack` is the call stack at `console.error`. Messages are cut at 500 characters.
- **Stacks** (`request.stack`, console `error.stack`) are V8 stack strings with the recorder's own frames removed, up to 40 frames.
- **`requestId`** is unique per page load (`<random>-<n>`).

## Not covered here

- Risk 5 (requests made by service workers or on the server) cannot be seen by a page script.
- Risk 7 (permission wording) is a product question.
- The owner's own project (Next.js 16, TanStack Query, Zustand) and the real React DevTools extension: see "After the tasks: owner check" in the plan.
