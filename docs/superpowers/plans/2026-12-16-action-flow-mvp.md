# Action Flow MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Owner override:** the owner's standing rules replace the line above. Each task goes to the `implementer` agent, then the same brief goes to the `verifier` agent, at most 3 rounds per task, one task at a time.

**Goal:** A Chrome extension that turns one user action on any web page into a readable step-by-step story in a side panel.

**Architecture:** A recorder script runs inside every page from page start and stays dormant until the side panel connects to that tab. While recording it emits raw events (action, request, response, state, redraw, navigation, error) through a relay content script to the panel. The panel groups raw events into stories with a pure engine and draws them as a timeline.

**Tech Stack:** TypeScript, Chrome Manifest V3, React (panel), esbuild (one build script for all bundles), Vitest (unit), Playwright with Chromium (end to end), `@jridgewell/trace-mapping` (source maps). Fixture app: Vite + React 19.2.4.

**Spec:** `docs/superpowers/specs/2026-12-16-action-flow-design.md`

## Global Constraints

- Chrome only, Manifest V3, `minimum_chrome_version` 116, no remotely loaded code.
- Captured data stays in memory in the browser: no `chrome.storage`, no disk, no network calls carrying captured data. The only network calls the extension makes are fetching script and source-map files that the visited page already loads.
- While not recording, every wrapper passes its call straight through, reads nothing and keeps no buffer.
- No recorder failure may reach the page: every recorder entry point is wrapped so its own exceptions are swallowed, and the page's own return values and thrown errors pass through unchanged.
- Top-level frame only (`all_frames: false`).
- Limits: 50 stories per tab, 102400 bytes per captured body, settle time 1500 ms.
- All interface text lives in `src/panel/strings.ts` and `src/panel/glossary.ts`, in English, written for a reader with no CS background.
- Package manager pnpm, Node 22. Install current stable versions of dev tools; pin `react` and `react-dom` to `19.2.4` in the fixture app only.
- Git: local commits only, on branch `feat/ldj/actionFlowMvp`, conventional commit types. Never push. Commit steps run only if the owner has approved local commits for this repository.

## Review Focus

1. A response that is huge, binary or an endless stream: the page must still receive every byte, and the step shows "body not captured" with the reason. → Task 1 e2e `bodies.spec.ts`.
2. `fetch` called in unusual but legal ways (`fetch(new Request(url, {body}))`, a `ReadableStream` body, an aborted request, a rejected request): the page gets exactly what it would get without the extension, and a request whose body cannot be read safely is recorded as skipped. → Task 1 unit `network.test.ts`.
3. State values that are circular, enormous or exotic (DOM nodes, `Map`, `Set`, `BigInt`, functions, getters that throw): the preview never throws, never hangs and stays under its size limits. → Task 1 unit `preview.test.ts`.
4. A second action before the first story settles, and a response that arrives after its story closed: the response still joins its own request's story, never "Background activity". → Task 2 unit `engine.test.ts`.
5. The page reloads, navigates to another origin, or the user switches tabs while the panel is open: the panel reconnects, keeps earlier stories for that tab, and never shows another tab's stories. → Task 2 e2e `connection.spec.ts`.

## File Structure

```
package.json  tsconfig.json  build.mjs  vitest.config.ts  playwright.config.ts  .gitignore
extension/manifest.json            static manifest, copied to dist/
extension/sidepanel.html           panel shell
src/shared/events.ts               raw event types and message envelopes
src/shared/stack.ts                V8 stack-trace parsing
src/shared/preview.ts              safe summary and serialisation of arbitrary values
src/recorder/index.ts              entry for the MAIN-world bundle: wiring, recording flag, emit queue
src/recorder/context.ts            which action is "current"
src/recorder/actions.ts            user-action listeners and element labels
src/recorder/network.ts            fetch and XMLHttpRequest wrappers, body capture
src/recorder/errors.ts             uncaught errors, rejections, console.error
src/recorder/navigation.ts         pushState, replaceState, popstate
src/recorder/react.ts              hook sharing, clicked-element lookup, commit diff
src/relay/content.ts               isolated-world content script
src/background.ts                  service worker: icon click opens the side panel
src/panel/main.tsx  App.tsx  panel.css
src/panel/connection.ts            connects the panel to the active tab
src/panel/story/types.ts  engine.ts
src/panel/locate.ts                bundled position → original file and line
src/panel/mask.ts                  sensitive-value masking
src/panel/strings.ts  glossary.ts
src/panel/components/              Badge, ActionList, Timeline, StepCard, StepDetail, DataTree, EmptyState
fixtures/react-app/                Vite + React 19.2.4 test site with its own fake API
fixtures/fake-devtools/            tiny extension that claims React's hook the way React DevTools does
tests/unit/*.test.ts
tests/e2e/harness.ts  *.spec.ts
docs/capture-proof.md              what the capture proof found for spec risks 1, 2, 3, 4, 6
```

`dist/` after `pnpm build`: `manifest.json`, `sidepanel.html`, `recorder.js`, `relay.js`, `background.js`, `panel.js`, `panel.css`. `recorder.js`, `relay.js` and `background.js` are single-file IIFE bundles with no imports at run time; the recorder must execute synchronously at `document_start`.

## Shared contract (all tasks)

`src/shared/events.ts`, created in Task 1 and used unchanged by Tasks 2 and 3:

```ts
export type Confidence = 'observed' | 'probable';
export interface Preview { summary: string; data: unknown }            // data is JSON-safe
export interface RawLocation { url: string; line: number; column: number; original: boolean }
// original=true: already a source file path. false: a position in bundled code, to be resolved by source map.
export interface Body {
  kind: 'none' | 'json' | 'text' | 'form' | 'skipped';
  text?: string; truncated?: boolean; size?: number;
  reason?: 'binary' | 'stream' | 'too-large' | 'unreadable';
}
export interface ReactTarget {
  component: string | null;            // nearest component above the element
  componentPath: string[];             // up to 3 nearest component names, nearest first
  handler: { prop: string; name: string | null } | null;   // prop e.g. 'onClick'
  location: RawLocation | null;
}
interface Base { id: number; t: number; actionId: number | null }      // t = epoch ms
export type RawEvent =
  | (Base & { type: 'page'; url: string; react: { version: string; dev: boolean } | null })
  | (Base & { type: 'action'; kind: 'click' | 'submit' | 'enter' | 'change'; label: string; tag: string; react: ReactTarget | null })
  | (Base & { type: 'request'; requestId: string; api: 'fetch' | 'xhr'; method: string; url: string; headers: Record<string, string>; body: Body; stack: string })
  | (Base & { type: 'response'; requestId: string; status: number; statusText: string; durationMs: number; headers: Record<string, string>; body: Body; failure: string | null })
  | (Base & { type: 'state'; component: string; componentPath: string[]; changes: { index: number; before: Preview; after: Preview }[] })
  | (Base & { type: 'redraw'; components: string[]; mounted: string[] })
  | (Base & { type: 'navigation'; from: string; to: string; via: 'pushState' | 'replaceState' | 'popstate' })
  | (Base & { type: 'error'; kind: 'uncaught' | 'rejection' | 'console'; message: string; stack: string | null });

// page ⇄ relay, via window.postMessage; accept only messages whose event.source === window
export type PageMessage = { __af: 'events'; events: RawEvent[] } | { __af: 'ready' };
export type ControlMessage = { __af: 'control'; recording: boolean };
// relay ⇄ panel, over chrome.tabs.connect(tabId, { name: PORT_NAME })
export const PORT_NAME = 'af-panel';
export type RelayMessage = { type: 'hello'; url: string } | { type: 'events'; events: RawEvent[] };
export type PanelMessage = { type: 'pause'; paused: boolean };
export const REC_FLAG = '__af_rec';   // sessionStorage key, value '1'
export const BODY_CAP = 102400;
```

`actionId` is the `id` of the `action` event that was current when the event was produced, or `null`. An `action` event's own `actionId` equals its `id`. A `response` carries its request's `actionId`.

---

### Task 1: Recorder, relay, fixture site and capture proof

Model: Opus (implementer and verifier). This task settles spec risks 1, 2, 3, 4 and 6 before any interface is built.

**Files:**
- Create: everything under `src/shared/`, `src/recorder/`, `src/relay/`, `src/background.ts`, `extension/manifest.json`, `build.mjs`, project config files, `fixtures/`, `tests/e2e/harness.ts`, `docs/capture-proof.md`
- Test: `tests/unit/{stack,preview,network,context}.test.ts`, `tests/e2e/{capture,dormant,bodies,hook-sharing,limited}.spec.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: the shared contract above; `parseStack(stack: string): Frame[]` where `Frame = { fn: string | null; url: string; line: number; column: number; async: boolean }`; `preview(value: unknown): Preview`; the built extension in `dist/`; the fixture site; the e2e harness:
  ```ts
  launch(opts?: { fakeDevtools?: 'before' | 'after' }): Promise<{ context: BrowserContext; extensionId: string; close(): Promise<void> }>
  startRecording(context: BrowserContext, page: Page): Promise<{ events(): Promise<RawEvent[]>; stop(): Promise<void> }>
  ```
  `startRecording` evaluates in the extension's service worker: `chrome.tabs.connect(tabId, { name: PORT_NAME })` and collects `events` messages. The harness launches Chromium with a persistent context, `channel: 'chromium'`, headless, and `--disable-extensions-except` / `--load-extension` listing `dist` and, when asked, `fixtures/fake-devtools` before or after it.

**Fixture site** (`fixtures/react-app`, dev on port 47173 with `--strictPort`, production build previewed on 47174). The API is a Vite plugin registered for both `configureServer` and `configurePreviewServer`. Component tree: `App > ProductPage > ProductCard > Button`, plus `CartBadge`. `ProductCard` holds `const [cartItems, setCartItems] = useState([{id:1},{id:2}])` as its first state hook and `const [message, setMessage] = useState('')` as its second.

| `data-testid` | Behaviour |
|---|---|
| `add-ok` | named handler `handleAddToCart`: appends `{id:81}` to `cartItems`, then `await fetch('/api/cart', POST, JSON {productId:81, qty:1})` → 200 `{ok:true,count:3}`, `await res.json()`, then `setMessage('Added')` |
| `add-fail` | inline `onClick={() => addFailing(81)}`: POST `/api/cart-fail` → 500 `{error:'Out of stock'}`, then reads `data.item.id` (unhandled rejection) |
| `crash` | handler throws `new Error('Boom')` synchronously |
| `log` | `console.error('Something odd', {code: 7})` |
| `xhr` | `XMLHttpRequest` GET `/api/items` → 200 `[{id:1},{id:2}]`, then `setMessage('Loaded')` in `onload` |
| `nav` | `history.pushState({}, '', '/products/82')` |
| `login` (form submit) | POST `/api/login`, header `Authorization: Bearer abc123`, JSON `{email:'a@b.co', password:'hunter2'}` → 200 `{token:'t0k3n', user:{name:'Ada'}}` |
| `big` | GET `/api/big` → 300 KB JSON; page shows the item count |
| `stream` | GET `/api/stream` → `text/event-stream`, 3 chunks 200 ms apart; page shows the chunk count |
| `image` | GET `/api/image` → `image/png`; page shows the byte length |
| `chain` | `await fetch('/api/items')`, `await res.json()`, then `await fetch('/api/cart', POST, JSON {productId:1, qty:1})` |
| `later` | `setTimeout` 3000 ms, then GET `/api/items` |

`/?poll=1` adds a GET `/api/ping` every 1000 ms. `/plain.html` (in `public/`) is a page with no framework: a `fetch-items` button doing GET `/api/items` and a `crash` button.

`fixtures/fake-devtools` is a Manifest V3 extension with one MAIN-world `document_start` script that copies React DevTools' install rule: if `window.hasOwnProperty('__REACT_DEVTOOLS_GLOBAL_HOOK__')` it sets `window.__fakeDevtools = 'blocked'` and stops; otherwise it defines the hook as a non-writable own property with `__fake: true`, `supportsFiber: true`, `renderers: new Map()`, `inject` (stores the renderer, returns an id), and `onCommitFiberRoot` (increments `window.__fakeCommits`).

**Recorder rules** (the parts the signatures and tests do not determine):

- *Recording flag.* Recording is on while the relay has a panel port. The relay sets `sessionStorage[REC_FLAG] = '1'` on connect and removes it on disconnect, and posts `ControlMessage` to the page. At start the recorder reads `REC_FLAG` synchronously; if set, it records into a queue immediately so a reload with the panel open captures the page's first requests, and it discards the queue and clears the flag if no `control` message with `recording: true` arrives within 5000 ms. On start of recording it emits one `page` event.
- *Current action.* `context.ts` exposes `enter(actionId)`, `current(): number | null`. `enter` sets the id and clears it in the next macrotask. It is entered (a) by the capture-phase action listener on `window`, and (b) whenever a request that carries an `actionId` settles: the fetch promise, each `Response` body-read promise (`json`, `text`, `arrayBuffer`, `blob`, `formData`), and XHR `readystatechange`/`load`/`error` via capture listeners added in `send`. This carries the action into code that continues straight after an `await`, such as a second request. It is not expected to reach React updates made after an `await`, because React commits those in a later task of its own; such `state` and `redraw` events may carry `actionId: null`, and the story engine then places them by timing and marks them "probably related" (spec risk 4). Do not wrap timers or message channels to chase this.
- *Actions.* Capture-phase listeners on `window` for `click`, `submit`, `change` (only `select`, `input[type=checkbox|radio]`), and `keydown` with `key === 'Enter'` in an `input`. Label: `aria-label`, else for form fields their `<label>` text, else trimmed `innerText` (40 characters), else `value` for button-type inputs only (a typed value such as a password must never become a label), `placeholder`, `name`, else `<tag>`.
- *Bodies.* Request: string and `URLSearchParams` → `json` if it parses as JSON, else `form`/`text`; `FormData` → `form` with files as `[file name, size]`; `Blob`, `ArrayBuffer`, `ReadableStream`, and any `Request` object's own body → `skipped`. Response: read only when `content-type` is JSON, `+json`, `x-www-form-urlencoded` or `text/*` except `text/event-stream`, and `content-length` is absent or ≤ `BODY_CAP`. Read a clone through a reader, stop and cancel the clone at `BODY_CAP`, set `truncated`. Otherwise `skipped` with the reason. Never touch the response the page receives.
- *React hook sharing.* The recorder must never be the reason another tool fails to install its hook. Recommended mechanism: define a get/set accessor for `__REACT_DEVTOOLS_GLOBAL_HOOK__` on `Window.prototype` (not on `window`), whose getter returns the recorder's minimal hook (`supportsFiber`, `renderers`, `inject`, `onCommitFiberRoot`, `onCommitFiberUnmount`, `onPostCommitFiberRoot`, `checkDCE`) and whose setter adopts an assigned hook. At each check point (first DOM mutation, `DOMContentLoaded`, start of recording) compare `window.__REACT_DEVTOOLS_GLOBAL_HOOK__` with the recorder's own; if another hook is active and not yet wrapped, wrap its `inject` and `onCommitFiberRoot` (call the original first, always) and read its existing `renderers`. The implementer may change the mechanism if the `hook-sharing` tests demand it, and must record what worked in `docs/capture-proof.md`.
- *Clicked element → React.* Read the DOM node's `__reactProps$…` and `__reactFiber$…` keys. Walk up from `event.target` to the first node whose props contain the handler prop for the event (`onClick`, `onSubmit`, `onChange`, `onKeyDown`). Component names come from walking `fiber.return` over function, class, forward-ref and memo fibers (`type.displayName || type.name`, unwrapping `render`/`type`). Location: `fiber._debugSource` if present (`original: true`), else the first frame of `fiber._debugStack.stack` outside React and `node_modules` (`original: false`), else `null`.
- *Commits.* In `onCommitFiberRoot`, walk the committed tree. A component rendered if it has no `alternate` (mounted) or its `PerformedWork` flag (bit 1) is set. Emit one `redraw` per commit, and one `state` per component whose stateful hooks (`queue !== null`) differ by identity between the fiber and its alternate, `index` being the hook's position among stateful hooks.

- [ ] **Step 1: Scaffold and build pipeline.** Create the config files, `extension/manifest.json` (permissions `sidePanel`, `tabs`; `host_permissions` `<all_urls>`; two `content_scripts` entries at `document_start`, `all_frames: false`: `recorder.js` with `"world": "MAIN"` and `relay.js`; `side_panel.default_path` `sidepanel.html`; `background.service_worker` `background.js`), `build.mjs`, and scripts `build`, `test`, `e2e`, `fixture:dev`, `fixture:build`, `fixture:preview`. `background.ts` calls `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`. `.gitignore`: `node_modules`, `dist`, `test-results`, `playwright-report`. Run `pnpm build`; expected: `dist/` holds the seven files listed above (panel files may be stubs). If local commits are approved: `git init`, commit the existing `docs/` on `main` as `docs: design and plan`, then create `feat/ldj/actionFlowMvp`.

- [ ] **Step 2: Write failing unit tests.**

```ts
// tests/unit/stack.test.ts
test('parses named, anonymous and async V8 frames', () => {
  const frames = parseStack(`Error\n    at handleAddToCart (http://localhost:47173/src/ProductCard.tsx:12:9)\n    at http://localhost:47173/src/a.js:3:1\n    at async save (http://localhost:47173/src/b.js:7:5)`);
  expect(frames).toEqual([
    { fn: 'handleAddToCart', url: 'http://localhost:47173/src/ProductCard.tsx', line: 12, column: 9, async: false },
    { fn: null, url: 'http://localhost:47173/src/a.js', line: 3, column: 1, async: false },
    { fn: 'save', url: 'http://localhost:47173/src/b.js', line: 7, column: 5, async: true },
  ]);
});
test('returns [] for empty, null-ish or unparseable input', () => { expect(parseStack('')).toEqual([]); expect(parseStack('nonsense')).toEqual([]); });

// tests/unit/preview.test.ts
test.each([
  [[1, 2, 3], '3 items'], [[{ id: 1 }], '1 item'], ['Added', '"Added"'], [42, '42'], [true, 'true'], [null, 'null'], [undefined, 'undefined'],
  [{ id: 1, name: 'x' }, '{ id, name }'], [() => {}, 'function'], [10n, '10n'], [new Map([[1, 2]]), 'Map(1)'], [new Set([1]), 'Set(1)'],
])('summary of %o is %s', (value, summary) => expect(preview(value).summary).toBe(summary));
test('circular values do not throw and data is JSON-safe', () => { const a: any = { n: 1 }; a.self = a; expect(() => JSON.stringify(preview(a).data)).not.toThrow(); });
test('a getter that throws is replaced, not propagated', () => { const o = { get bad() { throw new Error('x'); } }; expect(() => preview(o)).not.toThrow(); });
test('limits: depth 4, 50 keys per object, 100 array items, 500 characters per string', () => { /* build values past each limit; assert the serialised data stops at the limit and marks the cut with '…' */ });
test('DOM nodes become their tag text', () => expect(preview(document.createElement('button')).summary).toBe('<button>'));

// tests/unit/network.test.ts  (happy-dom, fetch stubbed)
// Each test installs the wrappers with a spy emit, then:
test('dormant: fetch passes through and emits nothing');
test('recording: emits request then response sharing one requestId, with method, absolute url, JSON body and status');
test('the page receives a response whose body is still readable after capture');
test('fetch(new Request(url, { method: "POST", body })) → request body kind "skipped", and the page request body is not consumed');
test('a rejected fetch rejects with the identical error object and emits response with status 0 and failure = error message');
test('an aborted fetch rejects with the AbortError unchanged');
test('a throwing emit never reaches the caller');
test('response with content-length above BODY_CAP → skipped, reason "too-large"; image/png → reason "binary"; text/event-stream → reason "stream"');
test('a text body with no content-length longer than BODY_CAP → truncated true and text length BODY_CAP');

// tests/unit/context.test.ts
test('enter(5) makes current() 5 through microtasks and null after a macrotask');
```

- [ ] **Step 3: Run `pnpm test`.** Expected: all fail with missing modules.

- [ ] **Step 4: Implement `src/shared/*`, `src/recorder/context.ts`, `src/recorder/network.ts`** to the signatures above. `installNetwork(emit: (e: Omit<RawEvent,'id'|'t'>) => void, isRecording: () => boolean): void`.

- [ ] **Step 5: Run `pnpm test`.** Expected: all pass.

- [ ] **Step 6: Build the fixture site and `fixtures/fake-devtools`** as specified. Run `pnpm fixture:dev` and open `http://localhost:47173`; expected: every button behaves as its table row says, with the extension not loaded.

- [ ] **Step 7: Write failing e2e tests** (`playwright.config.ts` starts `fixture:dev` on 47173 and `fixture:preview` on 47174 as web servers).

```ts
// tests/e2e/capture.spec.ts  (dev site, recording on)
test('add-ok', async () => {
  // click add-ok, wait 2000 ms, then:
  expect(events[0].type).toBe('page');
  expect(events.slice(1).map(e => e.type).slice(0, 4)).toEqual(['action', 'request', 'state', 'redraw']);   // the request is sent inside the handler, before React commits
  const action = find('action'); const actionId = action.id;
  expect(action).toMatchObject({ kind: 'click', label: 'Add to cart', actionId });
  expect(action.react).toMatchObject({ component: 'Button', handler: { prop: 'onClick' } });
  expect(action.react.componentPath).toEqual(['Button', 'ProductCard', 'ProductPage']);
  expect(find('request')).toMatchObject({ method: 'POST', url: 'http://localhost:47173/api/cart', actionId, body: { kind: 'json', text: '{"productId":81,"qty":1}' } });
  expect(parseStack(find('request').stack).some(f => f.fn === 'handleAddToCart')).toBe(true);
  expect(find('response')).toMatchObject({ status: 200, actionId, failure: null, body: { kind: 'json' } });
  const states = all('state').filter(s => s.component === 'ProductCard');
  expect(states[0]).toMatchObject({ actionId, changes: [{ index: 0, before: { summary: '2 items' }, after: { summary: '3 items' } }] });
  expect(states[1]).toMatchObject({ changes: [{ index: 1, before: { summary: '""' }, after: { summary: '"Added"' } }] });
  expect([actionId, null]).toContain(states[1].actionId);          // after an await: either is acceptable; record which in capture-proof.json
  expect(all('redraw')[0].components).toContain('ProductCard');
});
test('add-fail: response 500 with the action id and body text containing "Out of stock", then error kind "rejection" whose message contains "id" (actionId is the action id or null; record which); handler name is null');
test('chain: both requests carry the action id');
test('crash: error kind "uncaught", message "Boom", with the action id');
test('log: error kind "console", message starting "Something odd", with the action id');
test('xhr: request api "xhr" with the action id, response 200, and a state change to "Loaded" is captured');
test('nav: navigation from "/…" to "/products/82" via "pushState" with the action id');
test('login: action kind "submit"; request headers include authorization; body text contains "hunter2" (masking is the panel\'s job)');
test('later: the delayed request has actionId null');
test('page event reports react.dev true and version starting "19.2"');
test('reload with recording on: a page event and the fixture\'s first requests are captured');
test('location probe: action.react.location is null or has url/line/column; write the observed value to test-results/capture-proof.json');

// tests/e2e/dormant.spec.ts
test('without startRecording, a click and a fetch produce no page messages');        // listen for window "message" with __af
test('after stop(), no further events arrive and sessionStorage has no __af_rec');
test('page behaviour is identical with the extension loaded: every fixture button ends in the same visible text as in Step 6');

// tests/e2e/bodies.spec.ts
test('big: page shows the full item count; response body skipped "too-large"');
test('stream: page shows 3 chunks; response body skipped "stream"');
test('image: page shows the byte length; response body skipped "binary"');

// tests/e2e/hook-sharing.spec.ts  — for each of: no fake devtools, 'before', 'after'
test('state events are captured after add-ok');
test('with fake devtools: window.__fakeDevtools !== "blocked", the active hook has __fake true, and window.__fakeCommits > 0');

// tests/e2e/limited.spec.ts
test('production build (47174): page event react.dev false; add-ok still yields action, request with body, response');
test('plain.html: page event react null; fetch-items yields action with react null, request, response; crash yields an uncaught error');
```

- [ ] **Step 8: Run `pnpm build && pnpm e2e`.** Expected: all fail (no events arrive).

- [ ] **Step 9: Implement the rest of the recorder and the relay** to the recorder rules above. `src/relay/content.ts`: on `chrome.runtime.onConnect` with `PORT_NAME`, set the flag, post `control` on, send `hello`, forward `events`; on disconnect, clear the flag and post `control` off; honour `pause`.

- [ ] **Step 10: Run `pnpm build && pnpm test && pnpm e2e`.** Expected: all pass. If a `hook-sharing` or `location probe` test cannot pass with the recommended mechanism, change the mechanism, not the test's intent.

- [ ] **Step 11: Write `docs/capture-proof.md`:** for each of spec risks 1, 2, 3, 4 and 6, what was tried, what worked on React 19.2.4, and what the panel can therefore rely on (in particular: is `location` available, and from which field).

- [ ] **Step 12: Commit** (`feat: recorder, relay and capture proof`).

---

### Task 2: Story engine, tab connection, source locations, masking

Model: Opus (implementer and verifier).

**Files:**
- Create: `src/panel/story/types.ts`, `src/panel/story/engine.ts`, `src/panel/connection.ts`, `src/panel/locate.ts`, `src/panel/mask.ts`, `src/panel/main.tsx`, `src/panel/App.tsx` (minimal: renders connection status and a plain list of story titles with step counts)
- Test: `tests/unit/{engine,mask,locate}.test.ts`, `tests/e2e/connection.spec.ts`

**Interfaces:**
- Consumes: the shared contract, `parseStack`, the harness. Read `docs/capture-proof.md` first.
- Produces:
  ```ts
  // story/types.ts
  export type StepKind = 'action' | 'handler' | 'state' | 'redraw' | 'request' | 'response' | 'navigation' | 'error';
  export type Tag = 'you' | 'page' | 'code' | 'data' | 'network';
  export interface Step { id: string; kind: StepKind; tag: Tag; t: number; confidence: Confidence; bad: boolean;
                          source: 'browser'; requestId?: string; events: RawEvent[] }   // events: 1, or several for a merged redraw
  export interface Story { id: string; kind: 'action' | 'load' | 'navigation' | 'background'; startedAt: number;
                           open: boolean; hasError: boolean; steps: Step[] }
  // story/engine.ts
  export function createEngine(opts?: { settleMs?: number; maxStories?: number }): Engine;
  export interface Engine { push(events: RawEvent[]): void; tick(now: number): void; stories(): Story[]; page(): Extract<RawEvent, {type:'page'}> | null; clear(): void }
  // connection.ts
  export type ConnState = { status: 'connecting' } | { status: 'recording'; tabId: number; url: string }
    | { status: 'paused'; tabId: number; url: string } | { status: 'needs-reload'; tabId: number } | { status: 'unsupported'; tabId: number };
  export function createConnection(onChange: (s: ConnState) => void, onEvents: (tabId: number, e: RawEvent[]) => void): { setPaused(p: boolean): void; reload(): void; dispose(): void };
  // locate.ts
  export interface Location { file: string; line: number }
  export function locate(raw: { url: string; line: number; column: number; original?: boolean }): Promise<Location | null>;
  export function anyResolved(): boolean;
  // mask.ts
  export function isSensitiveKey(key: string): boolean;
  export function maskHeaders(h: Record<string, string>): Record<string, string | Masked>;
  export function maskData(data: unknown): unknown;          // replaces sensitive values with Masked, at any depth
  export interface Masked { __masked: true; value: string }
  ```

**Engine rules:**

- The engine is pure: time comes only from event `t` and `tick(now)`.
- `page` event → remember it, and open a `load` story.
- `action` event → close any open non-background story, open an `action` story with an `action` step (tag `you`) followed, when `react.handler` is set, by a `handler` step (tag `code`).
- Any other event with `actionId` equal to a story's action id → that story, `confidence: 'observed'`, even if the story is closed.
- A `response` → the story holding its `requestId`, with its request's confidence, even if the story is closed.
- Any other event with `actionId === null`: if a story is open → that story, `confidence: 'probable'` in an `action` story and `'observed'` in a `load` or `navigation` story (what follows a page load belongs to it). If none is open: a `navigation` opens a `navigation` story; everything else goes to the single `background` story, which is always last in `stories()`.
- A story closes on `tick(now)` when it has no request without a response and `now - lastEventT >= settleMs` (default 1500). So that a page which polls cannot keep a story open for ever (added after Task 2's verification):
  - in an `action` story only the story's own events count towards this: events carrying its action id and the responses to those requests. `probable` events join while the story is open but neither reset the clock nor hold it open;
  - a `load` or `navigation` story closes no later than 10000 ms after it opened;
  - an event that would join the open story by timing alone first checks whether that story has already settled at the event's own `t`, so routing does not depend on when `tick` ran;
  - a `response` whose request is unknown goes to the `background` story.
- Adjacent `redraw` events in one story merge into one step.
- Tags: state → `data`; redraw → `page`; request, response → `network`; navigation → `page`; error → `code`.
- `bad`: errors, and responses with `status >= 400` or a `failure`. `hasError` is true if any step is bad.
- Steps stay sorted by `t`, ties by event `id`. `source: 'browser'` and `requestId` are the hooks the phase-2 server add-on will use to insert its steps.
- `stories()` returns newest first, at most `maxStories` (default 50) plus the background story; the oldest closed story is dropped first.

**Connection rules:** the panel follows the active tab of its own window, or the tab in `?tabId=` when that parameter is present (used by tests). It connects with `chrome.tabs.connect`. On tab switch it disconnects the old tab (which stops recording there) and connects the new one. On `chrome.tabs.onUpdated` with `status: 'loading'` or a port disconnect it reconnects, retrying every 200 ms for up to 5 s. If no `hello` arrives: `needs-reload` for `http`/`https` pages, `unsupported` otherwise. `App` keeps one engine per tab id in a `Map`, so stories survive reloads and tab switches for as long as the panel is open, and removes a tab's engine on `chrome.tabs.onRemoved`.

**Locate rules:** `original: true` → return it directly with the path shortened to its last three segments. Otherwise fetch the script at `url`, read its `sourceMappingURL` (inline data URL or a separate file), decode with `@jridgewell/trace-mapping`, and return the original position; cache scripts and maps per URL for the panel's lifetime; any failure → `null`. Use what `docs/capture-proof.md` says about where usable positions come from.

**Mask rules:** sensitive keys match `/pass(word|wd|phrase)|^pass$|secret|token|api[-_]?key|authorization|cookie|session|credential/i`. Headers `authorization`, `cookie`, `set-cookie`, `proxy-authorization` and `x-api-key` are always masked.

- [ ] **Step 1: Write failing unit tests.** Build event sequences with a small `ev()` helper; assert on `stories()`.

```ts
// tests/unit/engine.test.ts
test('add-ok sequence → one action story: kinds action, handler, request, state, redraw, response, state, redraw; the last state and redraw (actionId null) are "probable", the rest "observed"; open until tick(lastT + 1500)');
test('events with actionId null inside a load story are "observed"');
test('add-fail → hasError true; response step bad; error step bad');
test('event with actionId null while a story is open → confidence "probable"');
test('event with actionId null and no open story → background story, listed last');
test('second action before settle closes the first story and opens another');
test('a response arriving after its story closed joins that story, not background');          // Review Focus 4
test('a response for story A arriving while story B is open joins A');                        // Review Focus 4
test('a story with a pending request does not close on tick, however late');
test('adjacent redraws merge into one step with both events; a state step between them prevents the merge');
test('navigation with no open story opens a navigation story; inside an action story it is a step');
test('page event opens a load story and page() returns it');
test('the 51st story drops the oldest closed one; background is kept');
test('steps are ordered by t then id even when pushed out of order');
test('clear() empties stories and keeps page()');

// tests/unit/mask.test.ts
test.each(['password', 'Passwd', 'accessToken', 'api_key', 'API-KEY', 'client_secret', 'sessionId'])('%s is sensitive', k => expect(isSensitiveKey(k)).toBe(true));
test.each(['email', 'name', 'productId', 'qty', 'passenger'])('%s is not sensitive', k => expect(isSensitiveKey(k)).toBe(false));
test('maskData({email:"a@b.co", password:"hunter2", nested:{token:"t"}}) keeps email and wraps both secrets as {__masked:true, value}');
test('maskHeaders masks authorization and cookie regardless of letter case and keeps content-type');

// tests/unit/locate.test.ts  (fetch stubbed with a tiny generated bundle + map)
test('resolves a bundled position to its original file and line');
test('original:true is returned without fetching');
test('missing source map, fetch failure or malformed map → null');
test('a second lookup in the same file does not fetch again');
```

- [ ] **Step 2: Run `pnpm test`.** Expected: new tests fail with missing modules.
- [ ] **Step 3: Implement `engine.ts`, `mask.ts`, `locate.ts`.**
- [ ] **Step 4: Run `pnpm test`.** Expected: all pass.
- [ ] **Step 5: Write failing e2e tests.** The panel is opened as an ordinary tab at `chrome-extension://<id>/sidepanel.html?tabId=<n>`; add `openPanel(context, page): Promise<Page>` to the harness.

```ts
// tests/e2e/connection.spec.ts
test('opening the panel on an already-loaded fixture page shows status "recording" and, after add-ok, one story titled with the action');
test('reloading the fixture page keeps the earlier story and adds a load story');                 // Review Focus 5
test('navigating the tab to http://localhost:47174 (another origin) reconnects and records there');// Review Focus 5
test('closing the panel tab stops recording: sessionStorage has no __af_rec and a click emits no page message');
test('a tab opened on chrome://version shows status "unsupported"');
test('two fixture tabs with one panel each: each panel lists only its own tab\'s stories');       // Review Focus 5
```

- [ ] **Step 6: Run `pnpm build && pnpm e2e`.** Expected: the new spec fails.
- [ ] **Step 7: Implement `connection.ts`, `main.tsx`, minimal `App.tsx`;** `App` calls `engine.tick(Date.now())` every 250 ms while any story is open.
- [ ] **Step 8: Run `pnpm build && pnpm test && pnpm e2e`.** Expected: all pass, including Task 1's.
- [ ] **Step 9: Commit** (`feat: story engine, tab connection, locations and masking`).

---

### Task 3: The side panel interface

Model: Sonnet (implementer and verifier).

**Files:**
- Create: `src/panel/strings.ts`, `src/panel/glossary.ts`, `src/panel/components/*`, `src/panel/panel.css`
- Modify: `src/panel/App.tsx`, `extension/sidepanel.html`
- Test: `tests/unit/{strings,glossary}.test.ts`, `tests/e2e/{panel,panel-limited}.spec.ts`

**Interfaces:**
- Consumes: `Engine`, `Story`, `Step`, `ConnState`, `createConnection`, `locate`, `anyResolved`, `maskData`, `maskHeaders`, `Masked`, `parseStack`.
- Produces:
  ```ts
  // strings.ts
  export function storyTitle(story: Story): string;
  export function stepSentence(step: Step): string;
  export function stepDetail(step: Step): string;
  // glossary.ts
  export function explain(step: Step): { title: string; text: string } | null;
  ```

**Layout** (spec section 5): top to bottom — detail badge; controls `Pause`/`Resume` and `Clear`; "Recent actions" list, newest first, red dot when `hasError`, the newest selected automatically unless the user has picked another; the selected story's timeline of numbered step cards. Each card shows the sentence, the detail line, the tag, and a "probably related" mark when `confidence === 'probable'`. Clicking a card expands it in place. Panel width is 320–480 px; use system fonts, support light and dark through `prefers-color-scheme`, and give every interactive element a keyboard focus style and an accessible name.

**Exact copy:**

| Case | Sentence | Detail line |
|---|---|---|
| action click | `You clicked "{label}"` | `{tag} in {component}` (omit ` in …` when no component) |
| action submit / enter / change | `You submitted "{label}"` / `You pressed Enter in "{label}"` / `You changed "{label}"` | same |
| handler, named | `This function ran` | `{name}()` + ` · {file}:{line}` when located |
| handler, anonymous | `This function ran` | `a click handler in {component}` (`click` from the prop: `onSubmit` → `submit`) |
| state | `Saved data changed` | `{component}: {before.summary} → {after.summary}`; several changes → `{component}: {n} values changed` |
| redraw | `The screen updated` | `{n} components redrawn` (`1 component redrawn`) |
| request | `A request was sent` | `{METHOD} {path and query}` (full URL when the origin differs from the page) |
| response, status < 400 | `The server answered` | `{status} · {durationMs} ms` |
| response, status ≥ 400 | `The server said no` | `{status} · {message}` where message is the body's `error` or `message` field when it has one, else `statusText` |
| response, failure | `The request never got an answer` | `{failure}` |
| navigation | `The page address changed` | `{from path} → {to path}` |
| error uncaught / rejection | `The code crashed here` | `{message}` + ` · {file}:{line}` when located |
| error console | `An error was logged` | `{message}` |

Story titles: action story → its action sentence without `You ` (`Clicked "Add to cart"`); load → `Opened {path}`; navigation → `Went to {path}`; background → `Background activity`.

Badge: `Full detail` when `page.react?.dev` is true or `anyResolved()` is true; otherwise `Limited detail — this site's code is compressed`, with the line `Function and component names were shortened by the site, so some steps can't be named.` When `page.react` is null add `This page doesn't use React, so component steps aren't available.`

Connection states: `needs-reload` → `Reload this page once so Action Flow can start listening.` with a `Reload page` button; `unsupported` → `Action Flow can't run on this kind of page.`; `paused` → a `Paused` banner; recording with no stories → `Do something on the page, like clicking a button, and its story will appear here.`

**Expanded step:** a `DataTree` (collapsible, two levels open by default) for what the step carries — request: headers and body; response: headers and body; state: before and after for each change; action: element and component path; error: message and stack frames. All data passes through `maskData`/`maskHeaders`; a masked value renders as `••••••` with a `Show` button that reveals that one value. A skipped body renders `Body not captured: {reason sentence}` (`it is a file or image`, `it is a continuous stream`, `it is larger than 100 KB`, `it could not be read`); a truncated one adds `Showing the first 100 KB.` Requests and errors list their function chain from `parseStack`, hiding frames from `node_modules`, React and the extension, each resolved through `locate` when possible. Below the data: the `What does this mean?` note from `explain`. A `Open larger` button opens the step's data in a centred overlay covering the panel.

**Glossary** (`explain`): request steps by method — GET, POST, PUT, PATCH, DELETE. Response steps by status — 200, 201, 204, 301, 302, 304, 400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504, else by family 2xx/3xx/4xx/5xx; failure → a note on requests that never reached the server. Error steps by message pattern — `Cannot read properties of undefined/null`, `is not defined`, `is not a function`, `Failed to fetch`, `Unexpected token … JSON`, `Maximum update depth exceeded`; otherwise a general note on reading an error. State, redraw and handler steps each get one fixed note explaining the idea. Writing rules: at most 3 sentences; define any technical word the first time it appears; say what it usually means for the person debugging; never state something false for the sake of simplicity.

- [ ] **Step 1: Write failing unit tests.**

```ts
// tests/unit/strings.test.ts — one test per row of the copy table, with a Step built from a RawEvent, e.g.
test('failed response', () => {
  expect(stepSentence(responseStep({ status: 500, body: { kind: 'json', text: '{"error":"Out of stock"}' } }))).toBe('The server said no');
  expect(stepDetail(responseStep({ status: 500, statusText: 'Internal Server Error', body: { kind: 'json', text: '{"error":"Out of stock"}' } }))).toBe('500 · Out of stock');
});
test('anonymous handler', () => expect(stepDetail(handlerStep({ prop: 'onClick', name: null }, 'ProductCard'))).toBe('a click handler in ProductCard'));
test('story titles: action, load, navigation, background');
test('cross-origin request shows the full URL; same-origin shows path and query');

// tests/unit/glossary.test.ts
test('every listed method, status code and error pattern returns a note with non-empty title and text');
test('unlisted 418 falls back to the 4xx note; unlisted 599 to 5xx');
test('every note is at most 3 sentences');
test('state, redraw and handler steps each return a note');
```

- [ ] **Step 2: Run `pnpm test`.** Expected: new tests fail.
- [ ] **Step 3: Implement `strings.ts` and `glossary.ts`.**
- [ ] **Step 4: Run `pnpm test`.** Expected: all pass.
- [ ] **Step 5: Write failing e2e tests.**

```ts
// tests/e2e/panel.spec.ts  (dev fixture, panel opened with openPanel)
test('add-ok: within 3 s of the click the timeline reads, in order: You clicked "Add to cart" / This function ran / A request was sent / Saved data changed / The screen updated / The server answered / Saved data changed / The screen updated; the badge reads "Full detail"');
test('add-ok: the first state step detail is "ProductCard: 2 items → 3 items"; the request step detail is "POST /api/cart"');
test('a step with confidence "probable" shows the text "probably related"; an "observed" step does not');
test('add-ok: expanding the request step shows productId 81 and qty 1, the function chain includes handleAddToCart, and a "What does this mean?" note is visible');
test('add-fail: the action has a red dot; steps "The server said no" (detail "500 · Out of stock") and "The code crashed here" are marked bad; the handler detail is "a click handler in ProductCard" or names a component from the path');
test('login: the expanded request shows password and Authorization as •••••• and the text "hunter2" is absent from the DOM until Show is clicked for that value');
test('big / stream / image: the expanded response shows "Body not captured" with the matching reason');
test('later: after 4 s there is a "Background activity" entry holding the delayed request, and the click story does not contain it');
test('Pause stops new stories from appearing; Resume restores them; Clear empties the list');
test('selecting an older action shows its timeline, and a new action does not steal the selection');
test('if capture-proof.json reports a location: the handler detail for add-ok ends with "ProductCard.tsx:{line}"');
test('axe scan of the panel with one expanded step reports no serious or critical violations');   // @axe-core/playwright

// tests/e2e/panel-limited.spec.ts
test('production build: badge reads "Limited detail — this site\'s code is compressed"; add-ok still shows request and response steps with data');
test('plain.html: badge area includes "This page doesn\'t use React"; fetch-items shows action, request, response and no state, redraw or handler steps');
```

- [ ] **Step 6: Run `pnpm build && pnpm e2e`.** Expected: the two new specs fail.
- [ ] **Step 7: Implement the components, `panel.css`, and the full `App.tsx`.**
- [ ] **Step 8: Run `pnpm build && pnpm test && pnpm e2e`.** Expected: all pass, including Tasks 1 and 2.
- [ ] **Step 9: Add `README.md`:** what the tool is, `pnpm install && pnpm build`, how to load `dist/` through `chrome://extensions` → Developer mode → Load unpacked, and how to run the tests.
- [ ] **Step 10: Commit** (`feat: side panel timeline, step detail and glossary`).

---

## After the tasks: owner check (manual)

Spec success criteria 1, 2 and 6 name the owner's own project, which the automated tests cannot run.

- [ ] Load `dist/` unpacked in Chrome, with React DevTools enabled.
- [ ] Run your own project (frontend and API) locally, open the panel, and perform one action that calls the API, one that fails on the server, and one that crashes in the browser.
- [ ] Note for each: is the component right, are the request and response bodies shown, is the error step in the right place, which steps are marked "probably related", and does React DevTools still work.
- [ ] Try one public production React site and one non-React site.
