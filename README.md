# Action Flow

A Chrome extension that turns one action on a web page into a readable, step-by-step story in a side panel. Click a button on a page and the panel tells you, in plain sentences, what was clicked, which function ran, what data changed, what was sent to the server, what came back, and where something went wrong. It is written for people who are new to code: every step has a plain sentence first, the technical detail second, and a short "What does this mean?" note.

It works on any site you visit. On a development build (for example `localhost`) it shows full detail. On a production site with compressed code it shows a reduced story and says so. Everything it captures stays in memory in your browser: nothing is saved to disk and nothing is sent anywhere.

## Build

Needs Node 22 or newer and pnpm.

```sh
pnpm install && pnpm build
```

This writes the extension to `dist/`.

## Load it in Chrome

1. Open `chrome://extensions`.
2. Switch on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `dist/` folder.
4. Open any web page, click the Action Flow icon in the toolbar, and the side panel opens. If the page was already open before the extension was installed, reload it once.

## Run the tests

```sh
pnpm test       # unit tests (Vitest)
pnpm e2e        # end-to-end tests (Playwright with Chromium; run pnpm build first)
pnpm typecheck  # TypeScript
```

`pnpm e2e` starts the fixture site itself (a small React app with a fake API, in `fixtures/react-app`, on ports 47173 and 47174). To try the panel by hand against it, run `pnpm fixture:dev` and open `http://localhost:47173/` in the browser that has the extension loaded.

## Where things are

- `src/recorder`, `src/relay`: the scripts that watch the page.
- `src/panel`: the side panel. All interface text is in `src/panel/strings.ts` and `src/panel/glossary.ts`.
- `docs/superpowers/specs`, `docs/superpowers/plans`: the design and the build plan.
- `docs/capture-proof.md`: what the recorder can and cannot observe.
