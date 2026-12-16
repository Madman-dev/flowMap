// The recorder is installed on every page but records nothing until a panel connects.
import { test, expect, chromium, type Page } from '@playwright/test';
import { DEV, FIXTURE_BUTTONS, firstPage, launch, openRecording, startRecording, visibleOutcome, waitForEvents } from './harness';

// Collects every window message carrying __af, from page start.
const LISTEN = () => {
  const seen: unknown[] = [];
  (window as unknown as { __afSeen: unknown[] }).__afSeen = seen;
  window.addEventListener('message', (e) => {
    if (e.data && typeof e.data === 'object' && '__af' in e.data) seen.push(e.data);
  });
};
const seen = (page: Page) => page.evaluate(() => (window as unknown as { __afSeen: unknown[] }).__afSeen.length);

test('without startRecording, a click and a fetch produce no page messages', async () => {
  const app = await launch();
  try {
    const page = await firstPage(app.context);
    await page.addInitScript(LISTEN);
    await page.goto(`${DEV}/`);
    await page.waitForLoadState('networkidle');
    await page.getByTestId('add-ok').click();
    const status = await page.evaluate(async () => (await fetch('/api/items')).status);
    expect(status).toBe(200);
    await page.waitForTimeout(1000);
    expect(await visibleOutcome(page)).toEqual({ message: 'Added', cart: 'Cart: 3', path: '/' });
    expect(await seen(page)).toBe(0);
    expect(await page.evaluate(() => sessionStorage.getItem('__af_rec'))).toBe(null);
  } finally {
    await app.close();
  }
});

test('after stop(), no further events arrive and sessionStorage has no __af_rec', async () => {
  const app = await launch();
  try {
    const page = await firstPage(app.context);
    await page.addInitScript(LISTEN);
    await page.goto(`${DEV}/`);
    await page.waitForLoadState('networkidle');
    const rec = await startRecording(app.context, page);
    expect(await page.evaluate(() => sessionStorage.getItem('__af_rec'))).toBe('1');
    await page.getByTestId('add-ok').click();
    await waitForEvents(rec, (e) => e.some((x) => x.type === 'response'));
    await page.waitForTimeout(500);
    await rec.stop();
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('__af_rec'))).toBe(null);
    await page.waitForTimeout(200);
    const count = (await rec.events()).length;
    const messagesBefore = await seen(page);
    await page.getByTestId('add-ok').click();
    await page.getByTestId('log').click();
    await page.evaluate(() => fetch('/api/items').then((r) => r.json()));
    await page.waitForTimeout(1000);
    expect((await rec.events()).length).toBe(count);
    expect(await seen(page)).toBe(messagesBefore);
    expect(await page.evaluate(() => sessionStorage.getItem('__af_rec'))).toBe(null);
  } finally {
    await app.close();
  }
});

test('page behaviour is identical with the extension loaded: every fixture button ends in the same visible text as in Step 6', async () => {
  test.setTimeout(180_000);
  const run = async (page: Page, record?: () => Promise<unknown>) => {
    const results: Record<string, unknown> = {};
    for (const button of FIXTURE_BUTTONS) {
      await page.goto(`${DEV}/`);
      await page.waitForLoadState('networkidle');
      if (record) await record();
      await page.getByTestId(button.id).click();
      await page.waitForTimeout(button.waitMs);
      results[button.id] = await visibleOutcome(page);
    }
    return results;
  };
  const expected = Object.fromEntries(FIXTURE_BUTTONS.map((b) => [b.id, b.expected]));

  // Without the extension.
  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  const baseline = await run(await browser.newPage());
  await browser.close();
  expect(baseline).toEqual(expected);

  const app = await launch();
  try {
    const page = await firstPage(app.context);
    // Extension loaded, dormant.
    expect(await run(page)).toEqual(baseline);
    // Extension loaded and recording.
    expect(await run(page, async () => { await startRecording(app.context, page); })).toEqual(baseline);
  } finally {
    await app.close();
  }
});

test('recording leaves the page\'s own fetch results untouched (status, body, errors)', async () => {
  const app = await launch();
  try {
    const { page } = await openRecording(app.context, `${DEV}/`);
    const sentHeaders: Record<string, string>[] = [];
    page.on('request', (r) => { if (r.url().endsWith('/api/items?h=1')) sentHeaders.push(r.headers()); });
    const result = await page.evaluate(async () => {
      // One-shot header values: the recorder must not consume them before the real fetch does.
      function* pairs() { yield ['x-gen', '1'] as [string, string]; }
      await fetch('/api/items?h=1', { headers: new Map([['x-token', 'abc']]).entries() as unknown as HeadersInit });
      await fetch('/api/items?h=1', { headers: pairs() as unknown as HeadersInit });
      const ok = await fetch('/api/cart', { method: 'POST', body: '{"a":1}' });
      const okBody = await ok.json();
      const fail = await fetch('/api/cart-fail', { method: 'POST' });
      const failText = await fail.text();
      const req = new Request('/api/cart', { method: 'POST', body: 'x' });
      const viaRequest = await fetch(req);
      const big = await (await fetch('/api/big')).text();
      let rejected = '';
      try { await fetch('http://localhost:1/never'); } catch (e) { rejected = (e as Error).name + ': ' + (e as Error).message; }
      let aborted = '';
      const c = new AbortController();
      const p = fetch('/api/stream', { signal: c.signal });
      c.abort();
      try { await p; } catch (e) { aborted = (e as Error).name; }
      return { okStatus: ok.status, okBody, failStatus: fail.status, failText, viaRequest: viaRequest.status, reqUsed: req.bodyUsed, bigLength: big.length, rejected, aborted };
    });
    expect(result).toEqual({
      okStatus: 200, okBody: { ok: true, count: 3 }, failStatus: 500, failText: '{"error":"Out of stock"}',
      viaRequest: 200, reqUsed: true, bigLength: result.bigLength, rejected: 'TypeError: Failed to fetch', aborted: 'AbortError',
    });
    expect(result.bigLength).toBeGreaterThan(300 * 1024);
    expect(sentHeaders).toHaveLength(2);
    expect(sentHeaders[0]['x-token']).toBe('abc');
    expect(sentHeaders[1]['x-gen']).toBe('1');
  } finally {
    await app.close();
  }
});
