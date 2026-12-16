// The panel on pages where less can be known: a minified production build, and a page without React.
import { test, expect, type Page } from '@playwright/test';
import { DEV, PREVIEW, firstPage, launch, openPanel } from './harness';

let app: Awaited<ReturnType<typeof launch>>;
test.beforeEach(async () => { app = await launch(); });
test.afterEach(async () => { await app.close(); });

async function setup(url: string): Promise<{ page: Page; panel: Page }> {
  const page = await firstPage(app.context);
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  const panel = await openPanel(app.context, page);
  await expect(panel.getByTestId('status')).toHaveAttribute('data-status', 'recording');
  return { page, panel };
}

const stepOf = (panel: Page, sentence: string) => panel.getByTestId('step').filter({ has: panel.getByTestId('step-sentence').filter({ hasText: sentence }) });

test('production build: badge reads "Limited detail — this site\'s code is compressed"; add-ok still shows request and response steps with data', async () => {
  const { page, panel } = await setup(`${PREVIEW}/`);
  await page.getByTestId('add-ok').click();
  await expect(panel.getByTestId('badge')).toContainText("Limited detail — this site's code is compressed");
  await expect(panel.getByTestId('badge')).toContainText("Function and component names were shortened by the site, so some steps can't be named.");
  await expect(panel.getByTestId('badge')).toHaveAttribute('data-level', 'limited');
  const request = stepOf(panel, 'A request was sent');
  await expect(request.getByTestId('step-detail-line')).toHaveText('POST /api/cart');
  await expect(stepOf(panel, 'The server answered')).toBeVisible();
  await request.getByRole('button').first().click();
  await expect(request.locator('[data-testid="data-node"][data-key="productId"]')).toContainText('81');
  const response = stepOf(panel, 'The server answered');
  await response.getByRole('button').first().click();
  await expect(response.locator('[data-testid="data-node"][data-key="count"]')).toContainText('3');
});

test('plain.html: badge area includes "This page doesn\'t use React"; fetch-items shows action, request, response and no state, redraw or handler steps', async () => {
  const { page, panel } = await setup(`${DEV}/plain.html`);
  await page.getByTestId('fetch-items').click();
  await expect(panel.getByTestId('badge')).toContainText("This page doesn't use React, so component steps aren't available.");
  // A page without React may or may not be compressed; the panel cannot tell, so it must not claim it.
  await expect(panel.getByTestId('badge')).toContainText('Limited detail');
  await expect(panel.getByTestId('badge')).not.toContainText('compressed');
  await expect(panel.getByTestId('badge')).not.toContainText('shortened by the site');
  await expect(panel.getByTestId('step-sentence')).toHaveText(['You clicked "Fetch items"', 'A request was sent', 'The server answered'], { timeout: 5000 });
  const kinds = await panel.getByTestId('story').first().getAttribute('data-step-kinds');
  expect(kinds).not.toMatch(/state|redraw|handler/);
  await expect(panel.getByTestId('step-detail-line').first()).toHaveText('button');
});
