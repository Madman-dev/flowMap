// The panel attaches to its tab, follows reloads and navigation, and only ever shows its own tab's stories.
// The panel is opened as an ordinary tab at sidepanel.html?tabId=<n> (harness openPanel).
import { test, expect, type Page } from '@playwright/test';
import { DEV, PREVIEW, firstPage, launch, openPanel } from './harness';

let app: Awaited<ReturnType<typeof launch>>;
test.beforeEach(async () => { app = await launch(); });
test.afterEach(async () => { await app.close(); });

const status = (panel: Page) => panel.getByTestId('status');
const stories = (panel: Page) => panel.getByTestId('story');
const titles = (panel: Page) => panel.getByTestId('story-title');

async function openFixture(url = `${DEV}/`): Promise<Page> {
  const page = await firstPage(app.context);
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  return page;
}

async function addOk(page: Page): Promise<void> {
  await page.getByTestId('add-ok').click();
  await expect(page.getByTestId('message')).toHaveText('Added');
}

test('opening the panel on an already-loaded fixture page shows status "recording" and, after add-ok, one story titled with the action', async () => {
  const page = await openFixture();
  const panel = await openPanel(app.context, page);
  await expect(status(panel)).toHaveAttribute('data-status', 'recording');
  await expect(status(panel)).toHaveAttribute('data-url', `${DEV}/`);
  await expect(stories(panel)).toHaveCount(0);
  await addOk(page);
  await expect(stories(panel)).toHaveCount(1);
  await expect(titles(panel)).toHaveText(['Clicked "Add to cart"']);
  const story = stories(panel).first();
  await expect(story).toHaveAttribute('data-kind', 'action');
  await expect(story).toHaveAttribute('data-step-kinds', /^action handler request .*response/);
  await expect(story.getByTestId('story-steps')).toHaveText(/^\d+ steps$/);
  // The story settles 1500 ms after its last event (the panel ticks the engine).
  await expect(story).toHaveAttribute('data-open', 'false', { timeout: 5000 });
  await expect(stories(panel)).toHaveCount(1);
});

test('reloading the fixture page keeps the earlier story and adds a load story', async () => {
  const page = await openFixture();
  const panel = await openPanel(app.context, page);
  await expect(status(panel)).toHaveAttribute('data-status', 'recording');
  await addOk(page);
  await expect(titles(panel)).toHaveText(['Clicked "Add to cart"']);
  await expect(stories(panel).first()).toHaveAttribute('data-step-kinds', /response/);

  await page.reload();
  await page.waitForLoadState('load');
  await expect(stories(panel)).toHaveCount(2);
  await expect(titles(panel)).toHaveText(['Opened /', 'Clicked "Add to cart"']);
  const load = stories(panel).first();
  await expect(load).toHaveAttribute('data-kind', 'load');
  // The recorder ran from document start, so the app's first render belongs to the load story.
  await expect(load).toHaveAttribute('data-step-kinds', /redraw/);
  await expect(status(panel)).toHaveAttribute('data-status', 'recording');

  // Still recording after the reload.
  await addOk(page);
  await expect(titles(panel)).toHaveText(['Clicked "Add to cart"', 'Opened /', 'Clicked "Add to cart"']);
});

test('navigating the tab to http://localhost:47174 (another origin) reconnects and records there', async () => {
  const page = await openFixture();
  const panel = await openPanel(app.context, page);
  await expect(status(panel)).toHaveAttribute('data-status', 'recording');
  await addOk(page);
  await expect(titles(panel)).toHaveText(['Clicked "Add to cart"']);

  await page.goto(`${PREVIEW}/`);
  await page.waitForLoadState('networkidle');
  await expect(status(panel)).toHaveAttribute('data-url', `${PREVIEW}/`);
  await expect(status(panel)).toHaveAttribute('data-status', 'recording');
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('__af_rec'))).toBe('1');

  await page.getByTestId('log').click();
  await expect(titles(panel).first()).toHaveText('Clicked "Log an error"');
  // The earlier story is kept. When the panel reconnected before the new page's first render, that
  // render is captured as an "Opened /" load story in between (timing decides).
  await expect.poll(() => titles(panel).allTextContents()).toEqual(
    expect.arrayContaining(['Clicked "Log an error"', 'Clicked "Add to cart"']),
  );
  const all = await titles(panel).allTextContents();
  expect(all[0]).toBe('Clicked "Log an error"');
  expect(all[all.length - 1]).toBe('Clicked "Add to cart"');
  expect(all.slice(1, -1).every((t) => t === 'Opened /')).toBe(true);
  expect(all.length).toBeLessThanOrEqual(3);
  await expect(stories(panel).first()).toHaveAttribute('data-step-kinds', 'action handler error');
  await expect(stories(panel).first()).toHaveAttribute('data-has-error', 'true');
});

test('closing the panel tab stops recording: sessionStorage has no __af_rec and a click emits no page message', async () => {
  const page = await firstPage(app.context);
  await page.addInitScript(() => {
    const seen: unknown[] = [];
    (window as unknown as { __afSeen: unknown[] }).__afSeen = seen;
    window.addEventListener('message', (e) => {
      if (e.data && typeof e.data === 'object' && '__af' in e.data) seen.push(e.data);
    });
  });
  await page.goto(`${DEV}/`);
  await page.waitForLoadState('networkidle');
  const panel = await openPanel(app.context, page);
  await expect(status(panel)).toHaveAttribute('data-status', 'recording');
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('__af_rec'))).toBe('1');
  await addOk(page);
  await expect(stories(panel)).toHaveCount(1);
  const seenWhileRecording = await page.evaluate(() => (window as unknown as { __afSeen: unknown[] }).__afSeen.length);
  expect(seenWhileRecording).toBeGreaterThan(0);

  await panel.close();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('__af_rec'))).toBe(null);
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => (window as unknown as { __afSeen: unknown[] }).__afSeen.length);
  await page.getByTestId('log').click();
  await page.getByTestId('add-ok').click();
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => (window as unknown as { __afSeen: unknown[] }).__afSeen.length)).toBe(before);
  expect(await page.evaluate(() => sessionStorage.getItem('__af_rec'))).toBe(null);
});

test('a tab opened on chrome://version shows status "unsupported"', async () => {
  const page = await firstPage(app.context);
  await page.goto('chrome://version');
  const panel = await openPanel(app.context, page);
  await expect(status(panel)).toHaveAttribute('data-status', 'unsupported', { timeout: 10_000 });
  await expect(stories(panel)).toHaveCount(0);
});

test('two fixture tabs with one panel each: each panel lists only its own tab\'s stories', async () => {
  // Both tabs on the same address, so the panels can only tell them apart by tab id.
  const a = await openFixture();
  const b = await app.context.newPage();
  await b.goto(`${DEV}/`);
  await b.waitForLoadState('networkidle');
  const panelA = await openPanel(app.context, a);
  const panelB = await openPanel(app.context, b);
  await expect(status(panelA)).toHaveAttribute('data-status', 'recording');
  await expect(status(panelB)).toHaveAttribute('data-status', 'recording');
  expect(await status(panelA).getAttribute('data-tab-id')).not.toBe(await status(panelB).getAttribute('data-tab-id'));

  await addOk(a);
  await b.getByTestId('log').click();
  await b.getByTestId('crash').click();
  await expect(titles(panelA)).toHaveText(['Clicked "Add to cart"']);
  await expect(titles(panelB)).toHaveText(['Clicked "Crash"', 'Clicked "Log an error"']);
  // Nothing from the other tab arrives later either.
  await panelA.waitForTimeout(2000);
  await expect(titles(panelA)).toHaveText(['Clicked "Add to cart"']);
  await expect(titles(panelB)).toHaveText(['Clicked "Crash"', 'Clicked "Log an error"']);
  await expect(panelA.getByText('Log an error')).toHaveCount(0);
  await expect(panelB.getByText('Add to cart')).toHaveCount(0);
});

// Review Focus 5, tab switches: without ?tabId the panel follows the active tab of its window (as the
// real side panel does), stops recording in the tab it leaves, and keeps each tab's stories apart.
test('without ?tabId the panel follows the active tab, stops recording in the tab it leaves, and keeps each tab\'s stories', async () => {
  const a = await openFixture();
  const b = await app.context.newPage();
  await b.goto(`${DEV}/?second=1`);
  await b.waitForLoadState('networkidle');
  const panel = await app.context.newPage();
  await panel.goto(`chrome-extension://${app.extensionId}/sidepanel.html`);
  // The panel's own tab is active first: an extension page cannot be recorded.
  await expect(status(panel)).toHaveAttribute('data-status', 'unsupported', { timeout: 10_000 });

  await a.bringToFront();
  await expect(status(panel)).toHaveAttribute('data-url', `${DEV}/`);
  await expect(status(panel)).toHaveAttribute('data-status', 'recording');
  await addOk(a);
  await expect(titles(panel)).toHaveText(['Clicked "Add to cart"']);

  await b.bringToFront();
  await expect(status(panel)).toHaveAttribute('data-url', `${DEV}/?second=1`);
  await expect(status(panel)).toHaveAttribute('data-status', 'recording');
  await expect.poll(() => a.evaluate(() => sessionStorage.getItem('__af_rec'))).toBe(null);
  await b.getByTestId('log').click();
  await expect(titles(panel)).toHaveText(['Clicked "Log an error"']);

  await a.bringToFront();
  await expect(status(panel)).toHaveAttribute('data-url', `${DEV}/`);
  await expect(titles(panel)).toHaveText(['Clicked "Add to cart"']);
  await expect.poll(() => b.evaluate(() => sessionStorage.getItem('__af_rec'))).toBe(null);
});
