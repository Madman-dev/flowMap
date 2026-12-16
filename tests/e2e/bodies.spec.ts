// Huge, streamed and binary responses: the page gets every byte; the step records "body not captured".
import { test, expect } from '@playwright/test';
import { DEV, FIXTURE_BUTTONS, finder, launch, openRecording, visibleOutcome, waitForEvents } from './harness';

let app: Awaited<ReturnType<typeof launch>>;
test.beforeEach(async () => { app = await launch(); });
test.afterEach(async () => { await app.close(); });

const expectedMessage = (id: string) => FIXTURE_BUTTONS.find((b) => b.id === id)!.expected.message;

async function run(testid: string) {
  const { page, rec } = await openRecording(app.context, `${DEV}/`);
  await page.getByTestId(testid).click();
  await expect(page.getByTestId('message')).toHaveText(expectedMessage(testid), { timeout: 5000 });
  const events = await waitForEvents(rec, (e) => e.some((x) => x.type === 'response'));
  const { find } = finder(events);
  const action = find('action');
  const request = find('request');
  const response = find('response');
  expect(request.actionId).toBe(action.id);
  expect(response).toMatchObject({ requestId: request.requestId, status: 200, actionId: action.id, failure: null });
  expect(await visibleOutcome(page)).toEqual(FIXTURE_BUTTONS.find((b) => b.id === testid)!.expected);
  return response;
}

test('big: page shows the full item count; response body skipped "too-large"', async () => {
  const response = await run('big');
  expect(expectedMessage('big')).toBe('Items: 2211');
  expect(response.body).toMatchObject({ kind: 'skipped', reason: 'too-large' });
  expect(response.body.size).toBe(Number(response.headers['content-length']));
  expect(response.body.size).toBeGreaterThan(300 * 1024);
  expect(response.body.text).toBeUndefined();
});

test('stream: page shows 3 chunks; response body skipped "stream"', async () => {
  const response = await run('stream');
  expect(expectedMessage('stream')).toBe('Chunks: 3');
  expect(response.body).toEqual({ kind: 'skipped', reason: 'stream' });
});

test('image: page shows the byte length; response body skipped "binary"', async () => {
  const response = await run('image');
  expect(expectedMessage('image')).toBe('Bytes: 70');
  expect(response.body).toMatchObject({ kind: 'skipped', reason: 'binary', size: 70 });
  expect(response.headers['content-type']).toBe('image/png');
});
