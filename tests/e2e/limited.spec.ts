// Reduced detail: a production React build, and a page with no framework at all.
import { test, expect } from '@playwright/test';
import { DEV, PREVIEW, finder, launch, openRecording, recordProof, waitForEvents } from './harness';

let app: Awaited<ReturnType<typeof launch>>;
test.beforeEach(async () => { app = await launch(); });
test.afterEach(async () => { await app.close(); });

test('production build (47174): page event react.dev false; add-ok still yields action, request with body, response', async () => {
  const { page, rec } = await openRecording(app.context, `${PREVIEW}/`);
  const pageEvent = finder(await rec.events()).find('page');
  expect(pageEvent.react).not.toBeNull();
  expect(pageEvent.react!.dev).toBe(false);
  expect(pageEvent.react!.version.startsWith('19.2')).toBe(true);
  await page.getByTestId('add-ok').click();
  await expect(page.getByTestId('message')).toHaveText('Added');
  const events = await waitForEvents(rec, (e) => e.some((x) => x.type === 'response'));
  const { find, all } = finder(events);
  const action = find('action');
  expect(action).toMatchObject({ kind: 'click', label: 'Add to cart', tag: 'button', actionId: action.id });
  expect(action.react).not.toBeNull();
  expect(action.react!.handler).toMatchObject({ prop: 'onClick' });
  const request = find('request');
  expect(request).toMatchObject({ method: 'POST', url: 'http://localhost:47174/api/cart', actionId: action.id, body: { kind: 'json', text: '{"productId":81,"qty":1}' } });
  expect(find('response')).toMatchObject({ requestId: request.requestId, status: 200, actionId: action.id, body: { kind: 'json', text: '{"ok":true,"count":3}' } });
  recordProof('production', {
    react: pageEvent.react,
    actionReact: action.react,
    stateEvents: all('state').length,
    redrawComponents: all('redraw')[0]?.components ?? null,
  });
});

test('plain.html: page event react null; fetch-items yields action with react null, request, response; crash yields an uncaught error', async () => {
  const { page, rec } = await openRecording(app.context, `${DEV}/plain.html`);
  const pageEvent = finder(await rec.events()).find('page');
  expect(pageEvent).toMatchObject({ url: 'http://localhost:47173/plain.html', react: null });

  await page.getByTestId('fetch-items').click();
  await expect(page.getByTestId('result')).toHaveText('Items: 2');
  let events = await waitForEvents(rec, (e) => e.some((x) => x.type === 'response'));
  let f = finder(events);
  const action = f.find('action');
  expect(action).toMatchObject({ kind: 'click', label: 'Fetch items', tag: 'button', react: null });
  const request = f.find('request');
  expect(request).toMatchObject({ method: 'GET', url: 'http://localhost:47173/api/items', actionId: action.id });
  expect(f.find('response')).toMatchObject({ requestId: request.requestId, status: 200, actionId: action.id, body: { kind: 'json', text: '[{"id":1},{"id":2}]' } });

  await page.getByTestId('crash').click();
  events = await waitForEvents(rec, (e) => e.some((x) => x.type === 'error'));
  f = finder(events);
  const crash = f.find('action', (a) => a.label === 'Crash');
  expect(f.find('error')).toMatchObject({ kind: 'uncaught', message: 'Boom', actionId: crash.id });
  expect(f.all('state')).toHaveLength(0);
  expect(f.all('redraw')).toHaveLength(0);
});
