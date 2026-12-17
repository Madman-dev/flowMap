// The side panel interface, opened as an ordinary tab against the dev fixture (harness openPanel).
import { test, expect, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync, readFileSync } from 'node:fs';
import { DEV, firstPage, launch, openPanel } from './harness';

let app: Awaited<ReturnType<typeof launch>>;
test.beforeEach(async () => { app = await launch(); });
test.afterEach(async () => { await app.close(); });

const stories = (panel: Page) => panel.getByTestId('story');
const steps = (panel: Page) => panel.getByTestId('step');
const sentences = (panel: Page) => panel.getByTestId('step-sentence');
const stepOf = (panel: Page, sentence: string | RegExp) => steps(panel).filter({ has: panel.getByTestId('step-sentence').filter({ hasText: sentence }) });

async function setup(): Promise<{ page: Page; panel: Page }> {
  const page = await firstPage(app.context);
  await page.goto(`${DEV}/`);
  await page.waitForLoadState('networkidle');
  const panel = await openPanel(app.context, page);
  await expect(panel.getByTestId('status')).toHaveAttribute('data-status', 'recording');
  return { page, panel };
}

const ADD_OK_SENTENCES = [
  'You clicked "Add to cart"', 'This function ran', 'A request was sent', 'Saved data changed',
  'The screen updated', 'The server answered', 'Saved data changed', 'The screen updated',
];

test('add-ok: within 3 s of the click the timeline reads, in order: You clicked "Add to cart" / This function ran / A request was sent / Saved data changed / The screen updated / The server answered / Saved data changed / The screen updated; the badge reads "Full detail"', async () => {
  const { page, panel } = await setup();
  await page.getByTestId('add-ok').click();
  await expect(sentences(panel)).toHaveText(ADD_OK_SENTENCES, { timeout: 3000 });
  await expect(panel.getByTestId('badge')).toContainText('Full detail');
  await expect(panel.getByTestId('badge')).toHaveAttribute('data-level', 'full');
  await expect(panel.getByRole('heading', { name: 'Recent actions' })).toBeVisible();
  await expect(panel.getByTestId('pause')).toHaveText('Pause');
});

test('add-ok: the first state step detail is "ProductCard: 2 items → 3 items"; the request step detail is "POST /api/cart"', async () => {
  const { page, panel } = await setup();
  await page.getByTestId('add-ok').click();
  await expect(sentences(panel)).toHaveCount(8, { timeout: 3000 });
  await expect(steps(panel).nth(3).getByTestId('step-detail-line')).toHaveText('ProductCard: 2 items → 3 items');
  await expect(steps(panel).nth(2).getByTestId('step-detail-line')).toHaveText('POST /api/cart');
  await expect(steps(panel).nth(5).getByTestId('step-detail-line')).toHaveText(/^200 · \d+ ms$/);
});

test('a step with confidence "probable" shows the text "probably related"; an "observed" step does not', async () => {
  const { page, panel } = await setup();
  await page.getByTestId('add-ok').click();
  await expect(sentences(panel)).toHaveCount(8, { timeout: 3000 });
  const probable = panel.locator('[data-testid="step"][data-confidence="probable"]');
  const observed = panel.locator('[data-testid="step"][data-confidence="observed"]');
  expect(await probable.count()).toBeGreaterThan(0);
  expect(await observed.count()).toBeGreaterThan(0);
  for (const step of await probable.all()) await expect(step).toContainText('probably related');
  for (const step of await observed.all()) await expect(step).not.toContainText('probably related');
});

test('add-ok: expanding the request step shows productId 81 and qty 1, the function chain includes handleAddToCart, and a "What does this mean?" note is visible', async () => {
  const { page, panel } = await setup();
  await page.getByTestId('add-ok').click();
  await expect(sentences(panel)).toHaveCount(8, { timeout: 3000 });
  const request = stepOf(panel, 'A request was sent');
  await request.getByRole('button').first().click();
  const detail = request.getByTestId('step-expanded');
  await expect(detail.locator('[data-testid="data-node"][data-key="productId"]')).toContainText('81');
  await expect(detail.locator('[data-testid="data-node"][data-key="qty"]')).toContainText('1');
  await expect(detail.getByTestId('function-chain')).toContainText('handleAddToCart');
  await expect(detail.getByText('What does this mean?')).toBeVisible();
  await expect(detail.getByTestId('note')).toContainText('POST request');
  // Opening it a second time collapses it again.
  await request.getByRole('button').first().click();
  await expect(request.getByTestId('step-expanded')).toHaveCount(0);
});

test('add-fail: the action has a red dot; steps "The server said no" (detail "500 · Out of stock") and "The code crashed here" are marked bad; the handler detail is "a click handler in ProductCard" or names a component from the path', async () => {
  const { page, panel } = await setup();
  await page.getByTestId('add-fail').click();
  await expect(stories(panel).first()).toHaveAttribute('data-has-error', 'true', { timeout: 5000 });
  await expect(stories(panel).first().getByTestId('error-dot')).toBeVisible();
  const no = stepOf(panel, 'The server said no');
  await expect(no.getByTestId('step-detail-line')).toHaveText('500 · Out of stock');
  await expect(no).toHaveAttribute('data-bad', 'true');
  const crash = stepOf(panel, 'The code crashed here');
  await expect(crash).toHaveAttribute('data-bad', 'true', { timeout: 5000 });
  await expect(crash.getByTestId('step-detail-line')).toContainText("Cannot read properties of undefined");
  await expect(stepOf(panel, 'This function ran').getByTestId('step-detail-line')).toHaveText(/^a click handler in (ProductCard|Button|ProductPage)$/);
  // The crash note explains the message in plain words.
  await crash.getByRole('button').first().click();
  await expect(crash.getByTestId('note')).toContainText('undefined');
  await expect(stepOf(panel, 'You clicked "Add (fails)"')).toHaveAttribute('data-bad', 'false');
});

test('login: the expanded request shows password and Authorization as •••••• and the text "hunter2" is absent from the DOM until Show is clicked for that value', async () => {
  const { page, panel } = await setup();
  await page.getByTestId('login-submit').click();
  await expect(stepOf(panel, 'The server answered')).toBeVisible({ timeout: 5000 });
  const request = stepOf(panel, 'A request was sent');
  await request.getByRole('button').first().click();
  const node = (key: string): Locator => request.locator(`[data-testid="data-node"][data-key="${key}"]`);
  await expect(node('password')).toContainText('••••••');
  await expect(node('authorization')).toContainText('••••••');
  await expect(node('email')).toContainText('a@b.co');
  expect(await panel.content()).not.toContain('hunter2');
  expect(await panel.content()).not.toContain('abc123');
  await node('password').getByRole('button', { name: 'Show hidden password' }).click();
  await expect(node('password')).toContainText('hunter2');
  expect(await panel.content()).not.toContain('abc123');   // only that one value was revealed
  await expect(node('authorization')).toContainText('••••••');
  await node('password').getByRole('button', { name: 'Hide password again' }).click();
  expect(await panel.content()).not.toContain('hunter2');
  // The response's token is masked too.
  const response = stepOf(panel, 'The server answered');
  await response.getByRole('button').first().click();
  expect(await panel.content()).not.toContain('t0k3n');
  await expect(response.locator('[data-testid="data-node"][data-key="token"]')).toContainText('••••••');
});

test('login: after typing a new email and password, the request shows the typed values, not the ones the form started with', async () => {
  const { page, panel } = await setup();
  await page.getByLabel('Email').fill('new@example.com');
  await page.getByLabel('Password').fill('changed-pass');
  await page.getByTestId('login-submit').click();
  await expect(stepOf(panel, 'The server answered')).toBeVisible({ timeout: 5000 });
  const request = stepOf(panel, 'A request was sent');
  await request.getByRole('button').first().click();
  const node = (key: string): Locator => request.locator(`[data-testid="data-node"][data-key="${key}"]`);
  await expect(node('email')).toContainText('new@example.com');
  expect(await panel.content()).not.toContain('changed-pass');
  await node('password').getByRole('button', { name: 'Show hidden password' }).click();
  await expect(node('password')).toContainText('changed-pass');
});

for (const [id, reason] of [['big', 'it is larger than 100 KB'], ['stream', 'it is a continuous stream'], ['image', 'it is a file or image']] as const) {
  test(`${id}: the expanded response shows "Body not captured" with the matching reason`, async () => {
    const { page, panel } = await setup();
    await page.getByTestId(id).click();
    const response = stepOf(panel, 'The server answered');
    await expect(response).toBeVisible({ timeout: 5000 });
    await response.getByRole('button').first().click();
    await expect(response.getByTestId('step-expanded')).toContainText(`Body not captured: ${reason}`);
  });
}

test('later: after 4 s there is a "Background activity" entry holding the delayed request, and the click story does not contain it', async () => {
  const { page, panel } = await setup();
  await page.getByTestId('later').click();
  await expect(stories(panel).first()).toHaveAttribute('data-kind', 'action');
  await expect(stories(panel).filter({ has: panel.getByTestId('story-title').filter({ hasText: 'Background activity' }) })).toHaveCount(1, { timeout: 8000 });
  const click = stories(panel).filter({ has: panel.getByTestId('story-title').filter({ hasText: 'Clicked "Load later"' }) });
  expect(await click.getAttribute('data-step-kinds')).not.toContain('request');
  const background = stories(panel).filter({ has: panel.getByTestId('story-title').filter({ hasText: 'Background activity' }) });
  expect(await background.getAttribute('data-step-kinds')).toContain('request');
  await background.getByRole('button').click();
  await expect(stepOf(panel, 'A request was sent').getByTestId('step-detail-line')).toHaveText('GET /api/items');
});

test('Pause stops new stories from appearing; Resume restores them; Clear empties the list', async () => {
  const { page, panel } = await setup();
  await page.getByTestId('add-ok').click();
  await expect(stories(panel)).toHaveCount(1);
  await panel.getByTestId('pause').click();
  await expect(panel.getByTestId('pause')).toHaveText('Resume');
  await expect(panel.getByTestId('paused-banner')).toContainText('Paused');
  await expect(panel.getByTestId('status')).toHaveAttribute('data-status', 'paused');
  await expect(panel.getByTestId('status')).toHaveAttribute('data-status', 'paused');
  await page.getByTestId('log').click();
  await page.waitForTimeout(2500);
  await expect(stories(panel)).toHaveCount(1);
  await expect(panel.getByTestId('story-title')).toHaveText(['Clicked "Add to cart"']);

  await panel.getByTestId('pause').click();
  await expect(panel.getByTestId('pause')).toHaveText('Pause');
  await expect(panel.getByTestId('paused-banner')).toHaveCount(0);
  await expect(async () => {
    await page.getByTestId('log').click();
    await expect(panel.getByTestId('story-title').filter({ hasText: 'Clicked "Log an error"' }).first()).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 10_000 });

  await panel.getByTestId('clear').click();
  await expect(stories(panel)).toHaveCount(0);
  await expect(panel.getByTestId('empty-state')).toContainText('Do something on the page, like clicking a button, and its story will appear here.');
  await expect(panel.getByTestId('clear')).toBeDisabled();
});

test('selecting an older action shows its timeline, and a new action does not steal the selection', async () => {
  const { page, panel } = await setup();
  await page.getByTestId('add-ok').click();
  await expect(sentences(panel)).toHaveCount(8, { timeout: 3000 });
  await expect(stories(panel).first()).toHaveAttribute('data-open', 'false', { timeout: 5000 });
  await page.getByTestId('log').click();
  await expect(stories(panel)).toHaveCount(2);
  // The newest is selected automatically.
  await expect(panel.getByTestId('timeline-title')).toHaveText('Clicked "Log an error"');
  await expect(stories(panel).first()).toHaveAttribute('data-selected', 'true');
  await stories(panel).nth(1).getByRole('button').click();
  await expect(panel.getByTestId('timeline-title')).toHaveText('Clicked "Add to cart"');
  await expect(sentences(panel)).toHaveText(ADD_OK_SENTENCES);
  await page.getByTestId('log').click();
  await expect(stories(panel)).toHaveCount(3);
  await expect(panel.getByTestId('timeline-title')).toHaveText('Clicked "Add to cart"');
  await expect(stories(panel).nth(2)).toHaveAttribute('data-selected', 'true');
  await expect(stories(panel).first()).toHaveAttribute('data-selected', 'false');
});

test('if capture-proof.json reports a location: the handler detail for add-ok ends with "ProductCard.tsx:{line}"', async () => {
  const proofFile = new URL('../../test-results/capture-proof.json', import.meta.url);
  const proof = existsSync(proofFile) ? JSON.parse(readFileSync(proofFile, 'utf8')) as { location?: { observed?: { url: string } | null } } : {};
  const reported = Boolean(proof.location?.observed);
  const { page, panel } = await setup();
  await page.getByTestId('add-ok').click();
  const handler = stepOf(panel, 'This function ran').getByTestId('step-detail-line');
  if (reported) await expect(handler).toHaveText(/^handleAddToCart\(\) · (.*\/)?ProductCard\.tsx:\d+$/);
  else await expect(handler).toHaveText('handleAddToCart()');
});

test('axe scan of the panel with one expanded step reports no serious or critical violations', async () => {
  const { page, panel } = await setup();
  await page.getByTestId('add-fail').click();
  await expect(stories(panel).first()).toHaveAttribute('data-has-error', 'true', { timeout: 5000 });
  const request = stepOf(panel, 'A request was sent');
  await request.getByRole('button').first().click();
  await expect(request.getByTestId('step-expanded')).toBeVisible();
  const bad = async () => {
    const result = await new AxeBuilder({ page: panel }).analyze();
    return result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
  };
  expect(await bad()).toEqual([]);
  await panel.emulateMedia({ colorScheme: 'dark' });
  await panel.waitForTimeout(400);   // let the colour transition finish before measuring contrast
  expect(await bad()).toEqual([]);
});

test('Open larger shows the step data in an overlay that Escape closes', async () => {
  const { page, panel } = await setup();
  await page.getByTestId('add-ok').click();
  await expect(sentences(panel)).toHaveCount(8, { timeout: 3000 });
  const request = stepOf(panel, 'A request was sent');
  await request.getByRole('button').first().click();
  await request.getByTestId('open-larger').click();
  const overlay = panel.getByRole('dialog');
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText('productId');
  await panel.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
});
