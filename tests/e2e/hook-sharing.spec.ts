// React has one developer hook. The recorder must work with no other hook, and with a
// React DevTools-like extension loaded before or after it, without ever blocking that tool.
import { test, expect } from '@playwright/test';
import { DEV, finder, launch, openRecording, recordProof, waitForEvents } from './harness';

const MODES = [undefined, 'before', 'after'] as const;

for (const mode of MODES) {
  const name = mode ? `fake devtools ${mode}` : 'no fake devtools';

  test.describe(name, () => {
    let app: Awaited<ReturnType<typeof launch>>;
    test.beforeEach(async () => { app = await launch(mode ? { fakeDevtools: mode } : undefined); });
    test.afterEach(async () => { await app.close(); });

    test('state events are captured after add-ok', async () => {
      const { page, rec } = await openRecording(app.context, `${DEV}/`);
      const reactInfo = finder(await rec.events()).find('page').react;
      expect(reactInfo).toMatchObject({ dev: true });
      await page.getByTestId('add-ok').click();
      const events = await waitForEvents(rec, (e) => e.some((x) => x.type === 'state' && x.changes.some((c) => c.after.summary === '"Added"')));
      const { find, all } = finder(events);
      const actionId = find('action').id;
      const states = all('state').filter((s) => s.component === 'ProductCard');
      expect(states[0]).toMatchObject({ actionId, changes: [{ index: 0, before: { summary: '2 items' }, after: { summary: '3 items' } }] });
      expect(states[1]).toMatchObject({ changes: [{ index: 1, before: { summary: '""' }, after: { summary: '"Added"' } }] });
      expect(all('redraw')[0].components).toContain('ProductCard');
      expect(find('action').react).toMatchObject({ component: 'Button', componentPath: ['Button', 'ProductCard', 'ProductPage'] });
      await expect(page.getByTestId('message')).toHaveText('Added');
    });

    if (mode) {
      test('with fake devtools: window.__fakeDevtools !== "blocked", the active hook has __fake true, and window.__fakeCommits > 0', async () => {
        const { page, rec } = await openRecording(app.context, `${DEV}/`);
        await page.getByTestId('add-ok').click();
        await waitForEvents(rec, (e) => e.some((x) => x.type === 'state'));
        const facts = await page.evaluate(() => {
          const w = window as unknown as Record<string, any>;
          const hook = w.__REACT_DEVTOOLS_GLOBAL_HOOK__;
          return {
            fakeDevtools: w.__fakeDevtools,
            activeIsFake: !!(hook && hook.__fake === true),
            fakeCommits: w.__fakeCommits ?? 0,
            fakeRenderers: hook && hook.renderers ? hook.renderers.size : 0,
            ownHookProperty: Object.prototype.hasOwnProperty.call(window, '__REACT_DEVTOOLS_GLOBAL_HOOK__'),
            recorderAccessorOnPrototype: !!Object.getOwnPropertyDescriptor(Window.prototype, '__REACT_DEVTOOLS_GLOBAL_HOOK__'),
          };
        });
        expect(facts.fakeDevtools).not.toBe('blocked');
        expect(facts.fakeDevtools).toBe('installed');
        expect(facts.activeIsFake).toBe(true);
        expect(facts.fakeCommits).toBeGreaterThan(0);
        expect(facts.fakeRenderers).toBe(1);
        // The order the two extensions actually ran in: the recorder only adds its accessor when no hook exists yet.
        expect(facts.recorderAccessorOnPrototype).toBe(mode === 'after');
        recordProof(`hookSharing.${mode}`, facts);
      });
    }
  });
}
