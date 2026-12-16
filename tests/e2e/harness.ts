// End-to-end harness: Chromium with the built extension (and optionally the fake React DevTools),
// and a recorder session driven from the extension's service worker, as the panel will drive it.
import { chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORT_NAME, type RawEvent } from '../../src/shared/events';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const DIST = join(ROOT, 'dist');
export const FAKE_DEVTOOLS = join(ROOT, 'fixtures/fake-devtools');
export const DEV = 'http://localhost:47173';
export const PREVIEW = 'http://localhost:47174';

export type Ev<T extends RawEvent['type']> = Extract<RawEvent, { type: T }>;

async function extensionWorker(context: BrowserContext): Promise<Worker> {
  const existing = context.serviceWorkers().find((w) => w.url().startsWith('chrome-extension://'));
  if (existing) return existing;
  return context.waitForEvent('serviceworker', { predicate: (w) => w.url().startsWith('chrome-extension://') });
}

/** Chrome's id for an unpacked extension: SHA-256 of its absolute path, first 32 hex digits mapped to a–p. */
export function unpackedExtensionId(path: string): string {
  return createHash('sha256').update(path).digest('hex').slice(0, 32).replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
}

/**
 * Chrome runs document_start content scripts of different extensions in extension-id order, not in
 * --load-extension order (observed: the fake ran first in both orders). So the fake devtools is
 * copied to a folder whose id sorts before or after the recorder's id, which fixes who runs first.
 */
function fakeDevtoolsCopy(mode: 'before' | 'after'): string {
  const ownId = unpackedExtensionId(DIST);
  for (let n = 0; n < 10_000; n++) {
    const dir = join(ROOT, 'test-results', 'extensions', `fake-devtools-${mode}-${n}`);
    const id = unpackedExtensionId(dir);
    if (mode === 'before' ? id < ownId : id > ownId) {
      mkdirSync(dir, { recursive: true });
      for (const file of ['manifest.json', 'hook.js']) copyFileSync(join(FAKE_DEVTOOLS, file), join(dir, file));
      return dir;
    }
  }
  throw new Error('no folder name gives the wanted extension order');
}

export async function launch(opts?: { fakeDevtools?: 'before' | 'after' }): Promise<{ context: BrowserContext; extensionId: string; close(): Promise<void> }> {
  if (!existsSync(join(DIST, 'manifest.json'))) throw new Error('dist/ is missing: run `pnpm build` first');
  const mode = opts?.fakeDevtools;
  const extensions = mode === 'before' ? [fakeDevtoolsCopy(mode), DIST] : mode === 'after' ? [DIST, fakeDevtoolsCopy(mode)] : [DIST];
  const list = extensions.join(',');
  // '' = a fresh temporary profile that Playwright removes on close.
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${list}`, `--load-extension=${list}`],
  });
  const worker = await extensionWorker(context);
  const extensionId = new URL(worker.url()).host;
  if (extensionId !== unpackedExtensionId(DIST)) throw new Error(`unexpected extension id ${extensionId}: the load-order logic needs updating`);
  return { context, extensionId, close: () => context.close() };
}

/** The page Playwright opened with the persistent context, or a new one. */
export async function firstPage(context: BrowserContext): Promise<Page> {
  return context.pages()[0] ?? (await context.newPage());
}

interface HarnessState { events: RawEvent[]; hellos: string[]; connected: boolean; stopped: boolean }

export async function startRecording(
  context: BrowserContext,
  page: Page,
  opts?: { reconnectDelayMs?: number },
): Promise<{ events(): Promise<RawEvent[]>; stop(): Promise<void> }> {
  const worker = await extensionWorker(context);
  const key = `rec-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await worker.evaluate(
    async ({ key, url, portName, delay }) => {
      const tabs = await chrome.tabs.query({});
      const matching = tabs.filter((t) => t.url === url);
      const tab = matching.find((t) => t.active) ?? matching[0];
      if (!tab || tab.id === undefined) throw new Error(`no tab with url ${url}`);
      const tabId = tab.id;
      const state = { events: [] as unknown[], hellos: [] as string[], connected: false, stopped: false, port: null as chrome.runtime.Port | null, retryUntil: 0 };
      const g = globalThis as unknown as { __afHarness?: Record<string, typeof state> };
      (g.__afHarness ??= {})[key] = state;
      // Like the panel: connect, and after a disconnect (reload, navigation) reconnect after `delay`,
      // then keep retrying every 100 ms for up to 5 s.
      const connect = () => {
        if (state.stopped) return;
        const port = chrome.tabs.connect(tabId, { name: portName });
        state.port = port;
        port.onMessage.addListener((m: { type: string; url?: string; events?: unknown[] }) => {
          if (m.type === 'hello') { state.connected = true; state.hellos.push(String(m.url)); }
          else if (m.type === 'events' && Array.isArray(m.events)) state.events.push(...m.events);
        });
        port.onDisconnect.addListener(() => {
          void chrome.runtime.lastError;
          if (state.port !== port) return;
          const wasConnected = state.connected;
          state.connected = false;
          if (state.stopped) return;
          if (wasConnected) state.retryUntil = Date.now() + delay + 5000;
          if (Date.now() < state.retryUntil) setTimeout(connect, wasConnected ? delay : 100);
        });
      };
      connect();
      const started = Date.now();
      while (!state.connected && Date.now() - started < 5000) await new Promise((r) => setTimeout(r, 25));
      if (!state.connected) throw new Error('the relay did not answer');
    },
    { key, url: page.url(), portName: PORT_NAME, delay: opts?.reconnectDelayMs ?? 100 },
  );
  return {
    events: () => worker.evaluate((k) => (globalThis as unknown as { __afHarness: Record<string, HarnessState> }).__afHarness[k].events, key) as Promise<RawEvent[]>,
    stop: () =>
      worker.evaluate((k) => {
        const s = (globalThis as unknown as { __afHarness: Record<string, { stopped: boolean; port: chrome.runtime.Port | null }> }).__afHarness[k];
        s.stopped = true;
        try { s.port?.disconnect(); } catch { /* already gone */ }
      }, key),
  };
}

/**
 * The tab id Chrome gave `page`. Matched by URL; when several tabs share the URL, the page's title is
 * set to a one-off marker for the lookup and restored afterwards.
 */
async function tabIdOf(worker: Worker, page: Page): Promise<number> {
  const byUrl = await worker.evaluate(async (url) => (await chrome.tabs.query({})).filter((t) => t.url === url).map((t) => t.id ?? -1), page.url());
  if (byUrl.length === 1 && byUrl[0] >= 0) return byUrl[0];
  const marker = `af-tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const title = await page.evaluate((m) => { const old = document.title; document.title = m; return old; }, marker);
  try {
    let id = -1;
    await expect
      .poll(async () => {
        id = await worker.evaluate(async (m) => (await chrome.tabs.query({})).find((t) => t.title === m)?.id ?? -1, marker);
        return id;
      }, { timeout: 5000, intervals: [50] })
      .toBeGreaterThanOrEqual(0);
    return id;
  } finally {
    await page.evaluate((t) => { document.title = t; }, title);
  }
}

/** Opens the side panel as an ordinary tab, attached to `page`'s tab through `?tabId=`. */
export async function openPanel(context: BrowserContext, page: Page): Promise<Page> {
  const worker = await extensionWorker(context);
  const extensionId = new URL(worker.url()).host;
  const tabId = await tabIdOf(worker, page);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html?tabId=${tabId}`);
  return panel;
}

/** Waits until the session's events satisfy `ready`, and returns them. */
export async function waitForEvents(rec: { events(): Promise<RawEvent[]> }, ready: (events: RawEvent[]) => boolean, timeout = 8000): Promise<RawEvent[]> {
  let last: RawEvent[] = [];
  await expect
    .poll(async () => { last = await rec.events(); return ready(last); }, { timeout, intervals: [100] })
    .toBe(true);
  return last;
}

export function finder(events: RawEvent[]) {
  const all = <T extends RawEvent['type']>(type: T) => events.filter((e): e is Ev<T> => e.type === type);
  const find = <T extends RawEvent['type']>(type: T, where: (e: Ev<T>) => boolean = () => true) => {
    const found = all(type).find(where);
    if (!found) throw new Error(`no ${type} event: ${JSON.stringify(events.map((e) => e.type))}`);
    return found;
  };
  return { all, find };
}

/** Opens a fixture page, waits for it to settle, and starts recording on it. */
export async function openRecording(context: BrowserContext, url: string) {
  const page = await firstPage(context);
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  const rec = await startRecording(context, page);
  await waitForEvents(rec, (e) => e.some((x) => x.type === 'page'));
  return { page, rec };
}

/** Merges findings into test-results/capture-proof.json (read by docs/capture-proof.md). */
export function recordProof(key: string, value: unknown): void {
  const file = join(ROOT, 'test-results/capture-proof.json');
  mkdirSync(dirname(file), { recursive: true });
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch { data = {}; }
  data[key] = value;
  data.updatedAt = new Date().toISOString();
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

/** Visible outcome of each fixture button on the dev site, as observed without the extension (Step 6). */
export const FIXTURE_BUTTONS: { id: string; waitMs: number; expected: { message: string; cart: string; path: string } }[] = [
  { id: 'add-ok', waitMs: 1000, expected: { message: 'Added', cart: 'Cart: 3', path: '/' } },
  { id: 'add-fail', waitMs: 1000, expected: { message: '', cart: 'Cart: 2', path: '/' } },
  { id: 'crash', waitMs: 300, expected: { message: '', cart: 'Cart: 2', path: '/' } },
  { id: 'log', waitMs: 300, expected: { message: '', cart: 'Cart: 2', path: '/' } },
  { id: 'xhr', waitMs: 1000, expected: { message: 'Loaded', cart: 'Cart: 2', path: '/' } },
  { id: 'nav', waitMs: 300, expected: { message: '', cart: 'Cart: 2', path: '/products/82' } },
  { id: 'big', waitMs: 1500, expected: { message: 'Items: 2211', cart: 'Cart: 2', path: '/' } },
  { id: 'stream', waitMs: 1500, expected: { message: 'Chunks: 3', cart: 'Cart: 2', path: '/' } },
  { id: 'image', waitMs: 1000, expected: { message: 'Bytes: 70', cart: 'Cart: 2', path: '/' } },
  { id: 'chain', waitMs: 1000, expected: { message: '', cart: 'Cart: 2', path: '/' } },
  { id: 'login-submit', waitMs: 1000, expected: { message: 'Hello Ada', cart: 'Cart: 2', path: '/' } },
];

export async function visibleOutcome(page: Page): Promise<{ message: string; cart: string; path: string }> {
  return page.evaluate(() => ({
    message: document.querySelector('[data-testid="message"]')?.textContent ?? '',
    cart: document.querySelector('[data-testid="cart-count"]')?.textContent ?? '',
    path: location.pathname,
  }));
}
