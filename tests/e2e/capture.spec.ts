// Recording on, dev fixture (React 19.2.4 development build).
import { test, expect } from '@playwright/test';
import { DEV, finder, launch, openRecording, recordProof, startRecording, waitForEvents, firstPage } from './harness';
import { parseStack } from '../../src/shared/stack';
import type { RawEvent } from '../../src/shared/events';

let app: Awaited<ReturnType<typeof launch>>;
test.beforeEach(async () => { app = await launch(); });
test.afterEach(async () => { await app.close(); });

async function clickAndCollect(testid: string, waitMs = 2000) {
  const { page, rec } = await openRecording(app.context, `${DEV}/`);
  await page.getByTestId(testid).click();
  await page.waitForTimeout(waitMs);
  const events = await rec.events();
  return { page, rec, events, ...finder(events) };
}

test('add-ok', async () => {
  const { events, find, all } = await clickAndCollect('add-ok');
  expect(events[0].type).toBe('page');
  expect(events.slice(1).map((e) => e.type).slice(0, 4)).toEqual(['action', 'request', 'state', 'redraw']); // the request is sent inside the handler, before React commits
  const action = find('action');
  const actionId = action.id;
  expect(action).toMatchObject({ kind: 'click', label: 'Add to cart', actionId });
  expect(action.react).toMatchObject({ component: 'Button', handler: { prop: 'onClick' } });
  expect(action.react!.componentPath).toEqual(['Button', 'ProductCard', 'ProductPage']);
  expect(find('request')).toMatchObject({ method: 'POST', url: 'http://localhost:47173/api/cart', actionId, body: { kind: 'json', text: '{"productId":81,"qty":1}' } });
  expect(parseStack(find('request').stack).some((f) => f.fn === 'handleAddToCart')).toBe(true);
  expect(find('response')).toMatchObject({ status: 200, actionId, failure: null, body: { kind: 'json' } });
  const states = all('state').filter((s) => s.component === 'ProductCard');
  expect(states[0]).toMatchObject({ actionId, changes: [{ index: 0, before: { summary: '2 items' }, after: { summary: '3 items' } }] });
  expect(states[1]).toMatchObject({ changes: [{ index: 1, before: { summary: '""' }, after: { summary: '"Added"' } }] });
  expect([actionId, null]).toContain(states[1].actionId); // after an await: either is acceptable; recorded below
  expect(all('redraw')[0].components).toContain('ProductCard');

  const redraws = all('redraw');
  recordProof('addOk', {
    handlerName: action.react!.handler!.name,
    firstState: { actionId: states[0].actionId, carriesAction: states[0].actionId === actionId },
    stateAfterAwait: { actionId: states[1].actionId, carriesAction: states[1].actionId === actionId },
    redrawActionIds: redraws.map((r) => (r.actionId === actionId ? 'action' : r.actionId)),
    responseActionId: find('response').actionId === actionId ? 'action' : find('response').actionId,
    order: events.map((e) => e.type),
    firstRedrawComponents: redraws[0].components,
  });
});

test('add-fail: response 500 with the action id and body text containing "Out of stock", then error kind "rejection" whose message contains "id" (actionId is the action id or null; record which); handler name is null', async () => {
  const { find, all } = await clickAndCollect('add-fail');
  const action = find('action');
  const actionId = action.id;
  expect(action.react).toMatchObject({ component: 'Button', handler: { prop: 'onClick', name: null } });
  const request = find('request');
  expect(request).toMatchObject({ method: 'POST', url: 'http://localhost:47173/api/cart-fail', actionId });
  const response = find('response');
  expect(response).toMatchObject({ requestId: request.requestId, status: 500, actionId, failure: null, body: { kind: 'json' } });
  expect(response.body.text).toContain('Out of stock');
  const errors = all('error').filter((e) => e.kind === 'rejection');
  expect(errors).toHaveLength(1);
  expect(errors[0].message).toContain('id');
  expect([actionId, null]).toContain(errors[0].actionId);
  expect(errors[0].stack).toContain('addFailing');
  recordProof('addFail', {
    handlerName: action.react!.handler!.name,
    rejection: { message: errors[0].message, actionId: errors[0].actionId, carriesAction: errors[0].actionId === actionId },
    stackNames: parseStack(request.stack).map((f) => f.fn).filter(Boolean),
  });
});

test('chain: both requests carry the action id', async () => {
  const { find, all } = await clickAndCollect('chain');
  const actionId = find('action').id;
  const requests = all('request');
  expect(requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual(['GET /api/items', 'POST /api/cart']);
  expect(requests.map((r) => r.actionId)).toEqual([actionId, actionId]);
  expect(requests[1].body).toMatchObject({ kind: 'json', text: '{"productId":1,"qty":1}' });
  expect(all('response').map((r) => r.actionId)).toEqual([actionId, actionId]);
  recordProof('chain', { secondRequestCarriesAction: requests[1].actionId === actionId, secondRequestStack: parseStack(requests[1].stack).slice(0, 3) });
});

test('crash: error kind "uncaught", message "Boom", with the action id', async () => {
  const { find } = await clickAndCollect('crash', 800);
  const actionId = find('action').id;
  const error = find('error', (e) => e.kind === 'uncaught');
  expect(error).toMatchObject({ kind: 'uncaught', message: 'Boom', actionId });
  expect(error.stack).toContain('handleCrash');
});

test('log: error kind "console", message starting "Something odd", with the action id', async () => {
  const { find } = await clickAndCollect('log', 800);
  const actionId = find('action').id;
  const error = find('error', (e) => e.kind === 'console');
  expect(error.message.startsWith('Something odd')).toBe(true);
  expect(error.actionId).toBe(actionId);
  expect(error.stack).toContain('handleLog');
});

test('xhr: request api "xhr" with the action id, response 200, and a state change to "Loaded" is captured', async () => {
  const { find, all } = await clickAndCollect('xhr');
  const actionId = find('action').id;
  const request = find('request');
  expect(request).toMatchObject({ api: 'xhr', method: 'GET', url: 'http://localhost:47173/api/items', actionId, body: { kind: 'none' } });
  expect(find('response')).toMatchObject({ requestId: request.requestId, status: 200, actionId, failure: null, body: { kind: 'json', text: '[{"id":1},{"id":2}]' } });
  const loaded = all('state').find((s) => s.component === 'ProductCard' && s.changes.some((c) => c.after.summary === '"Loaded"'));
  expect(loaded).toBeTruthy();
  expect(loaded!.changes).toEqual([{ index: 1, before: { summary: '""', data: '' }, after: { summary: '"Loaded"', data: 'Loaded' } }]);
  recordProof('xhr', { loadedStateActionId: loaded!.actionId, carriesAction: loaded!.actionId === actionId });
});

test('nav: navigation from "/…" to "/products/82" via "pushState" with the action id', async () => {
  const { find } = await clickAndCollect('nav', 800);
  const actionId = find('action').id;
  const nav = find('navigation');
  expect(nav).toMatchObject({ via: 'pushState', actionId });
  expect(new URL(nav.from).pathname).toBe('/');
  expect(new URL(nav.to).pathname).toBe('/products/82');
  expect(nav.to).toBe('http://localhost:47173/products/82');
});

test('login: action kind "submit"; request headers include authorization; body text contains "hunter2" (masking is the panel\'s job)', async () => {
  const { find, all } = await clickAndCollect('login-submit');
  const submit = find('action', (a) => a.kind === 'submit');
  expect(submit).toMatchObject({ kind: 'submit', label: 'Log in', tag: 'form', actionId: submit.id });
  expect(submit.react).toMatchObject({ component: 'ProductCard', handler: { prop: 'onSubmit', name: 'handleLogin' } });
  const request = find('request');
  expect(request).toMatchObject({ method: 'POST', url: 'http://localhost:47173/api/login', actionId: submit.id });
  expect(request.headers.authorization).toBe('Bearer abc123');
  expect(request.body.kind).toBe('json');
  expect(request.body.text).toContain('hunter2');
  expect(find('response')).toMatchObject({ status: 200, actionId: submit.id, body: { kind: 'json', text: '{"token":"t0k3n","user":{"name":"Ada"}}' } });
  // Clicking a submit button also produces its own click action just before the submit.
  recordProof('login', { actionKinds: all('action').map((a) => a.kind) });
});

test('later: the delayed request has actionId null', async () => {
  const { find } = await clickAndCollect('later', 3800);
  const action = find('action');
  expect(action.react?.handler?.name).toBe('handleLater');
  const request = find('request', (r) => r.url === 'http://localhost:47173/api/items');
  expect(request.actionId).toBe(null);
  expect(request.t - action.t).toBeGreaterThanOrEqual(2900);
  expect(find('response', (r) => r.requestId === request.requestId).actionId).toBe(null);
});

test('page event reports react.dev true and version starting "19.2"', async () => {
  const { rec } = await openRecording(app.context, `${DEV}/`);
  const events = await rec.events();
  const page = finder(events).find('page');
  expect(page.url).toBe('http://localhost:47173/');
  expect(page.actionId).toBe(null);
  expect(page.react).not.toBeNull();
  expect(page.react!.dev).toBe(true);
  expect(page.react!.version.startsWith('19.2')).toBe(true);
  recordProof('pageEventDev', page.react);
});

test('reload with recording on: a page event and the fixture\'s first requests are captured', async () => {
  const page = await firstPage(app.context);
  await page.goto(`${DEV}/?poll=1`);
  await page.waitForLoadState('load'); // never "networkidle": the page polls
  await expect(page.getByTestId('add-ok')).toBeVisible();
  // Reconnect 1.5 s after the reload, so the page's first activity happens before the relay is back:
  // it can only arrive through the recorder's start-up queue.
  const rec = await startRecording(app.context, page, { reconnectDelayMs: 1500 });
  await waitForEvents(rec, (e) => e.some((x) => x.type === 'page'));
  const reloadedAt = Date.now();
  await page.reload();
  const events = await waitForEvents(rec, (e) => e.filter((x) => x.type === 'page').length >= 2 && e.some((x) => x.type === 'request' && x.t >= reloadedAt), 10_000);
  const pages = events.filter((e) => e.type === 'page');
  const second = pages[1];
  expect(second).toMatchObject({ url: 'http://localhost:47173/?poll=1', react: { dev: true } });
  const after = events.slice(events.indexOf(second) + 1);
  const firstRequest = after.find((e): e is Extract<RawEvent, { type: 'request' }> => e.type === 'request');
  expect(firstRequest).toMatchObject({ method: 'GET', url: 'http://localhost:47173/api/ping', actionId: null });
  // The first ping is sent as the app mounts, long before the delayed reconnect.
  expect(firstRequest!.t - reloadedAt).toBeLessThan(1500);
  const mount = after.find((e): e is Extract<RawEvent, { type: 'redraw' }> => e.type === 'redraw' && e.mounted.includes('App'));
  expect(mount).toBeTruthy();
  expect(mount!.mounted).toEqual(expect.arrayContaining(['App', 'ProductPage', 'ProductCard', 'CartBadge', 'Button']));
  recordProof('reload', { firstRequestMsAfterReload: firstRequest!.t - reloadedAt, mountCaptured: true });
});

test('location probe: action.react.location is null or has url/line/column; write the observed value to test-results/capture-proof.json', async () => {
  const { page, find } = await clickAndCollect('add-ok', 1000);
  const location = find('action').react!.location;
  if (location !== null) {
    expect(typeof location.url).toBe('string');
    expect(location.line).toBeGreaterThan(0);
    expect(location.column).toBeGreaterThan(0);
    expect(typeof location.original).toBe('boolean');
  }
  // What React 19.2.4 actually keeps on the fiber of the clicked element.
  const fiberFacts = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="add-ok"]')!;
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))!;
    const fiber = (el as unknown as Record<string, any>)[key];
    const describe = (f: any) => {
      const stack = f && f._debugStack;
      return {
        hasDebugSource: !!(f && f._debugSource),
        debugStackType: stack === undefined ? 'undefined' : stack === null ? 'null' : Object.prototype.toString.call(stack),
        debugStackTop: stack && typeof stack.stack === 'string' ? stack.stack.split('\n').slice(0, 5) : null,
        hasDebugTask: !!(f && f._debugTask),
        hasDebugOwner: !!(f && f._debugOwner),
      };
    };
    return { hostFiber: describe(fiber), ownerFiber: describe(fiber && fiber._debugOwner) };
  });
  recordProof('location', { observed: location, fiberFacts });
});
