# Action Flow — design

Date: 2026-12-16 · Status: awaiting approval · "Action Flow" is a working name.

Items marked **(decided)** were chosen by the owner in conversation. Items marked **(call)** are the designer's proposals that the owner has not yet confirmed. Everything else under "Left to the builder" is the builder's to settle.

## 1. Intent

When you are new to a codebase and short on time, finding out what a button actually does means jumping between the Elements, Network, Console and React DevTools panels and joining the pieces in your head. That is slow for anyone and close to impossible for a junior developer or someone without a CS degree.

Action Flow is a browser extension that turns one user action on a web page into one readable story: what was clicked, which component and function handled it, what data changed, what was sent to the server and in what shape, what came back, and where it failed and why.

**Who it is for (decided):** junior developers and people without a CS background. A beginner-friendly interface is the main focus. The owner is also the first user, on their own Next.js + NestJS project.

## 2. Goals, non-goals, anti-goals

**Goals for the MVP**

1. Works on any site the user visits (decided), with no setup in the site's code.
2. Shows full detail on a development build such as localhost, and a clearly labelled reduced story on production sites whose code is minified (decided).
3. One user action produces one story, drawn as a step-by-step timeline (decided) in a browser side panel (decided).
4. Every step is a plain sentence first and technical detail second.
5. Errors are part of the story: failed requests, crashes and logged errors appear as red steps at the point where they happened.

**Non-goals for the MVP**

- The server side of a request. This is the planned second phase (section 9), not part of this build.
- Frameworks other than React for the component and state steps. Non-React sites still get actions, requests, responses, navigation and errors.
- Browsers other than Chrome.
- Activity inside iframes, popups and other tabs.
- Every function call. The story shows meaningful steps only (call).
- AI-written explanations, saving or sharing stories, replaying a session, WebSocket and server-sent-event traffic, decoding React Server Component payloads, suggesting or applying fixes.

**Anti-goals (it has failed if any of these is true, even if it works)**

- It reads like DevTools: a wall of jargon that a beginner cannot follow.
- Any captured data leaves the user's machine.
- It breaks a visited site or makes it noticeably slower.
- It presents a guess as a fact. A step the tool is unsure about must say so.

## 3. Constraints

- **Minified code.** On production sites, component and function names are shortened to meaningless letters. The tool cannot recover them unless the site publishes source maps.
- **The browser boundary.** An extension sees what was sent to a server and what came back, and nothing in between.
- **Privacy (call).** Captured requests include passwords, tokens and personal data. Everything stays in memory in the browser, nothing is written to disk or sent anywhere, and nothing is recorded unless the panel is open for that tab.
- **Distribution (call).** The MVP is installed locally by the owner as an unpacked extension. It is still built to Chrome Web Store rules (Manifest V3, no remotely loaded code) so publishing later is not a rewrite. Store listing, review and a privacy policy are out of scope for the MVP.
- **First test project.** The owner's frontend uses Next.js 16, React 19.2, TanStack Query 5 and Zustand 5, and calls a separate NestJS 10 API. The MVP must work well there.

## 4. Approaches considered

All three use the same phase-2 server add-on. They differ in how the browser part captures an action.

| | 1. Extension listening inside the page | 2. Extension attaching Chrome's debugger | 3. Desktop app with a built-in browser |
|---|---|---|---|
| How | Wraps the page's request and error functions, listens for user events, reads React's developer hook | Connects through the DevTools protocol and records function calls | Own window with full debugger access |
| Detail | Meaningful steps plus the function chain leading to each request | Every function call, including framework internals | Same as 2 |
| Beginner cost | One-click install, no warnings | "Being debugged" banner, slower page | Must leave their normal browser and logins |
| Build effort | Smallest | Medium | Largest |

A fourth option, a plugin installed into each project, was dropped because it cannot work on sites the user only visits.

**Chosen: approach 1, as an MVP (decided).** It captures the depth the story needs and is the easiest to install. Approach 2's extra detail is mostly framework noise the tool would have to hide again; it can be added later as a deeper mode if the MVP proves too shallow.

## 5. What the user sees

### Layout

The user clicks the extension's toolbar icon and a side panel opens beside the page. It stays open while they use the page.

```
┌ page ────────────────────────┬ Action Flow ─────────────────┐
│                              │ Full detail · development    │
│   [ product image ]          │ ───────────────────────────  │
│   Product name               │ Recent actions               │
│                              │  ● Click "Add to cart"   ✕   │
│   [ Add to cart ]            │  ○ Opened /products/81       │
│                              │ ───────────────────────────  │
│                              │ ① You clicked "Add to cart"  │
│                              │    button in ProductCard     │
│                              │ ② This function ran          │
│                              │    handleAddToCart()         │
│                              │ ③ Saved data changed         │
│                              │    ProductCard: 2 → 3 items  │
│                              │ ④ A request was sent         │
│                              │    POST /api/cart            │
│                              │ ⑤ The server said no   (red) │
│                              │    500 · Out of stock        │
│                              │ ⑥ The code crashed     (red) │
│                              │    Cannot read 'id' of …     │
└──────────────────────────────┴──────────────────────────────┘
```

- **Detail badge** at the top: "Full detail" or "Limited detail — this site's code is compressed", with a one-line explanation of what is missing. The badge reports what the tool observed on this page (React says it is a development build, or names and source maps are readable), never a guess from the address (call). A production build served from localhost is "Limited"; an unminified staging site is "Full".
- **Recent actions**: newest first. A red mark shows an action whose story contains an error. Selecting one shows its timeline.
- **Timeline**: numbered steps, top to bottom (decided). Each step has a plain sentence, a technical line, and a small tag saying where it happened (you / page / code / data / network).
- **Step detail**: clicking a step expands it in place. It shows the data as a collapsible tree (request body, response body, state before and after), the chain of functions that led to it when known, and a short "What does this mean?" note. Data too large for the panel opens in a larger pop-out view (call).
- **Clear** and **Pause** controls.

### Step types

| Step | Plain sentence | Detail | Available |
|---|---|---|---|
| Action | You clicked "Add to cart" | element, its text, owning component | any site (component: React only) |
| Handler | This function ran | function name, component, file and line | readable on development builds |
| State | Saved data changed | component, before → after | React development builds |
| Redraw | The screen updated | which components were redrawn, grouped into one step | React; readable on development builds |
| Request | A request was sent | method, URL, headers, body, calling function chain | any site |
| Response | The server answered / said no | status, duration, headers, body | any site |
| Navigation | The page address changed | from → to | any site |
| Error | The code crashed here / an error was logged | message, location, stack | any site (location readable on development builds) |

Actions that start a story (call): click, form submit, pressing Enter in a field, a change on a select/checkbox/radio, and page load or address change.

### Beginner aids (call)

- A built-in glossary, written for someone with no CS background, supplies the "What does this mean?" notes: request methods, status-code families (2xx, 3xx, 4xx, 5xx) and the most common codes, and the most common JavaScript error messages. It is static text shipped with the extension.
- Anything the tool inferred instead of observed carries a "probably related" mark.
- Interface text is English, kept in one place so Korean can be added later.

## 6. How it works

Decided at the level of approach 1; the specifics below are calls.

**Three parts**

1. **Recorder**, running inside the page from the moment it starts loading. It:
   - listens for the starting actions listed above;
   - wraps `fetch` and `XMLHttpRequest` to record requests, responses and the call stack at the moment of the call;
   - listens for uncaught errors and unhandled promise rejections, and wraps `console.error`;
   - watches address changes (`pushState`, `replaceState`, `popstate`);
   - on React pages, finds the handler and owning component for the clicked element from React's own bookkeeping on the DOM node, and uses React's developer hook to learn which components redrew and how their state changed.
2. **Relay**, the extension's content and background scripts, which pass recorded events from the page to the panel.
3. **Panel**, the side-panel app, which groups events into stories and draws them.

**The recorder is always installed and normally dormant (call).** It is a static script placed in every page, on every site, at page start, because it cannot wrap functions the page has already captured and React only reports to a hook that exists before React loads. Until the panel is open for that tab it is dormant: its wrappers pass calls straight through, read nothing and keep no buffer. Consequences:

- Opening the panel on an already-loaded page works without a reload, and the story starts with the next action. Nothing from before the panel opened is shown.
- The one exception is a page that was already open when the extension was installed or updated. The panel detects that no recorder is present and asks the user to reload once.
- The dormant path must be cheap enough to meet success criterion 5.

**Scope of capture (call).** The top-level page of the tab only. Activity inside iframes, popups and other tabs (embedded widgets, sign-in popups) is not captured in the MVP.

**Living with React DevTools (call).** React reports to a single shared developer hook, and the React DevTools extension uses the same one. The recorder must work whether React DevTools is absent, loaded before it, or loaded after it, and must not break React DevTools: it attaches alongside an existing hook instead of replacing it, and installs a compatible one only when none exists.

**Grouping events into a story.** A story opens at a starting action and closes when a new starting action arrives or when things go quiet: no request from this story is still pending and no new event has arrived for a short settle time. An event joins the open story as *observed* if it happened inside the handler's own call or in its `await` chain, and as *probably related* if it is only close in time. Events with no open story (polling, timers) go into a separate "Background activity" entry so they do not pollute action stories.

**Original names and locations.** On development builds, positions in bundled code are translated to original file and line through source maps, which development servers publish. When a production site publishes source maps, the same path gives readable names there too.

**Sensitive values.** Password fields, `Authorization` and cookie headers, and values under keys that look like secrets (`password`, `token`, `secret` and similar) are masked by default and revealed per value on click.

**Limits.** Keep the most recent stories per tab (around 50) and cap each captured body (around 100 KB, text formats only), showing a "truncated" note beyond that. Bodies that are streamed, binary or larger than the cap are not read at all, so the page's own handling of them is never disturbed; the step shows the request or response with "body not captured" and the reason.

**Stack.** Chrome extension, Manifest V3, TypeScript, React for the panel.

## 7. Known limits and risks to prove first

The basic story (action, request, response, error) uses stable, documented browser features. The React-specific steps are less certain and should be proven on the owner's project before the interface is built on them.

1. **Handler and component location on React 19.** React 19 removed the per-element source field that earlier tools used to find a component's file and line. Another route is needed (React's development-only owner stack, or call stacks plus source maps). Fallback if none works: show the component name without file and line.
2. **State variable names.** At run time React knows a component's state values by position, not by the variable name in the code. The MVP shows "ProductCard: 2 → 3 items", not `cartItems: 2 → 3`. Recovering the name means reading the source through source maps; treat that as a stretch. Zustand store changes and TanStack Query results are a separate stretch.
3. **Anonymous handlers.** `onClick={() => addToCart(id)}` has no function name. The step then reads "a click handler in ProductCard", and the function chain captured at the request usually supplies the named function.
4. **Cause across waiting.** After an `await` or a timer, linking a later request back to the action is partly inference. This is what the "probably related" mark is for.
5. **Requests the page cannot see.** Requests made by a service worker, and data fetched on the server by Next.js before the page arrives, do not appear.
6. **Sharing React's hook.** Coexisting with React DevTools in either load order (section 6) is unproven and belongs in the capture proof.
7. **Permission wording.** Working on any site requires the "read and change data on all websites" permission, which is alarming to see at install. The privacy rules in section 3 exist partly to earn that trust.

## 8. Success criteria

1. On the owner's project running locally: perform an action that calls the API. Within about a second of it settling, the panel shows a story with the right component name, the request with its body, the response with its body, and any error, in the right order. File and line are shown when the capture proof finds a route to them; their absence does not fail this criterion (call). This holds with React DevTools installed and without it.
2. Same project, an action that fails on the server and one that crashes in the browser: each shows a red step that names what failed and where.
3. On a public production React site: an action produces a story with the action, requests, responses and errors, and the badge explains why function and component names are missing.
4. On a non-React site: the same as 3, with no broken or empty React steps.
5. With the panel closed, the recorder records nothing; pages behave and perform as they do without the extension.
6. Someone who has never opened DevTools can read a story and say in their own words what the action did and where it went wrong.

## 9. Later: the server side (phase 2, not designed here)

A small package installed in a Node project the user runs. It builds on OpenTelemetry, which already records NestJS handlers and database queries, and tags each request with an ID so its server steps slot in between "A request was sent" and "The server answered". It applies only to servers the user runs, and adds its ID header only for origins the user has enabled, since extra headers on arbitrary sites can make requests fail.

What the MVP owes phase 2: every request step carries a unique ID, and the story model allows steps from another source to be inserted between two existing steps.

## 10. Suggested build order

1. **Capture proof.** The recorder alone, printing events to the console, on the owner's project and on one public site. This settles risks 1 to 4 and 6.
2. **Stories.** Relay plus grouping, with tests on recorded event sequences.
3. **Panel.** Recent actions and the timeline.
4. **Step detail.** Data tree, function chain, glossary notes, masking.
5. **Limited-detail mode.** Badge, missing-name wording, non-React sites.

## 11. Left to the builder

- Extension build tooling and project layout.
- The exact settle time, story count and body-size caps.
- How events are passed between page, relay and panel, and how the panel reconnects after a page reload.
- How to detect a development build.
- Source-map loading and caching.
- Visual design details of the panel within the layout above.
- Test approach, beyond the rule that story grouping is tested on recorded sequences.
