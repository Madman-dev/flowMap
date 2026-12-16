// The story engine: raw events in, stories out. Pure: time comes only from event `t` and tick(now).
import { test, expect } from 'vitest';
import { createEngine } from '../../src/panel/story/engine';
import type { RawEvent } from '../../src/shared/events';
import type { Story } from '../../src/panel/story/types';

type Ev<T extends RawEvent['type']> = Extract<RawEvent, { type: T }>;
type Fields<T extends RawEvent['type']> = Partial<Omit<Ev<T>, 'type'>>;

// Defaults for each event type; tests override only what matters to them.
const DEFAULTS: { [T in RawEvent['type']]: Omit<Ev<T>, 'type' | 'id' | 't' | 'actionId'> } = {
  page: { url: 'http://localhost:5173/', react: { version: '19.2.4', dev: true } },
  action: { kind: 'click', label: 'Add to cart', tag: 'button', react: null },
  request: { requestId: 'r1', api: 'fetch', method: 'POST', url: 'http://localhost:5173/api/cart', headers: {}, body: { kind: 'none' }, stack: '' },
  response: { requestId: 'r1', status: 200, statusText: 'OK', durationMs: 20, headers: {}, body: { kind: 'none' }, failure: null },
  state: { component: 'ProductCard', componentPath: ['ProductCard'], changes: [] },
  redraw: { components: ['ProductCard'], mounted: [] },
  navigation: { from: 'http://localhost:5173/', to: 'http://localhost:5173/products/82', via: 'pushState' },
  error: { kind: 'uncaught', message: 'Boom', stack: null },
};

function ev<T extends RawEvent['type']>(type: T, id: number, t: number, actionId: number | null, fields: Fields<T> = {}): Ev<T> {
  const base = { type, id, t, actionId: type === 'action' ? id : actionId };
  return { ...DEFAULTS[type], ...base, ...fields } as unknown as Ev<T>;
}

const HANDLER_REACT = { component: 'Button', componentPath: ['Button', 'ProductCard', 'ProductPage'], handler: { prop: 'onClick', name: 'handleAddToCart' }, location: null };

const kinds = (s: Story) => s.steps.map((x) => x.kind);
const confidences = (s: Story) => s.steps.map((x) => x.confidence);

// The add-ok order captured on React 19.2.4 (docs/capture-proof.md, risk 4):
// action, request, state, redraw, response, then state + redraw after an await with actionId null.
function addOk(start = 1000, firstId = 2): RawEvent[] {
  const a = firstId;
  return [
    ev('action', a, start, a, { react: HANDLER_REACT }),
    ev('request', a + 1, start + 2, a, { requestId: `r${a}` }),
    ev('state', a + 2, start + 4, a),
    ev('redraw', a + 3, start + 5, a),
    ev('response', a + 4, start + 40, a, { requestId: `r${a}` }),
    ev('state', a + 5, start + 45, null),
    ev('redraw', a + 6, start + 46, null),
  ];
}

test('add-ok sequence → one action story: kinds action, handler, request, state, redraw, response, state, redraw; the last state and redraw (actionId null) are "probable", the rest "observed"; open until tick(lastT + 1500)', () => {
  const engine = createEngine();
  const events = addOk(1000);
  engine.push(events);
  const stories = engine.stories();
  expect(stories).toHaveLength(1);
  const [story] = stories;
  expect(story.kind).toBe('action');
  expect(story.startedAt).toBe(1000);
  expect(kinds(story)).toEqual(['action', 'handler', 'request', 'state', 'redraw', 'response', 'state', 'redraw']);
  expect(confidences(story)).toEqual(['observed', 'observed', 'observed', 'observed', 'observed', 'observed', 'probable', 'probable']);
  expect(story.steps.map((s) => s.tag)).toEqual(['you', 'code', 'network', 'data', 'page', 'network', 'data', 'page']);
  expect(story.steps.every((s) => s.source === 'browser')).toBe(true);
  expect(story.steps[2].requestId).toBe('r2');
  expect(story.steps[5].requestId).toBe('r2');
  expect(story.hasError).toBe(false);
  expect(new Set(story.steps.map((s) => s.id)).size).toBe(story.steps.length);

  // The settle clock runs from the last event that carries the action id (the response), not from
  // the "probably related" state and redraw after it.
  const lastT = events[4].t;
  expect(story.open).toBe(true);
  engine.tick(lastT + 1499);
  expect(engine.stories()[0].open).toBe(true);
  engine.tick(lastT + 1500);
  expect(engine.stories()[0].open).toBe(false);
});

test('an action without a React handler has no handler step', () => {
  const engine = createEngine();
  engine.push([ev('action', 1, 100, 1, { react: null })]);
  expect(kinds(engine.stories()[0])).toEqual(['action']);
  engine.push([ev('action', 2, 200, 2, { react: { ...HANDLER_REACT, handler: null } })]);
  expect(kinds(engine.stories()[0])).toEqual(['action']);
});

test('events with actionId null inside a load story are "observed"', () => {
  const engine = createEngine();
  engine.push([
    ev('page', 1, 100, null),
    ev('redraw', 2, 120, null, { mounted: ['App'] }),
    ev('request', 3, 130, null, { requestId: 'p1', method: 'GET', url: 'http://localhost:5173/api/ping' }),
    ev('response', 4, 160, null, { requestId: 'p1' }),
  ]);
  const [story] = engine.stories();
  expect(story.kind).toBe('load');
  expect(kinds(story)).toEqual(['redraw', 'request', 'response']);
  expect(confidences(story)).toEqual(['observed', 'observed', 'observed']);
});

test('add-fail → hasError true; response step bad; error step bad', () => {
  const engine = createEngine();
  engine.push([
    ev('action', 1, 100, 1, { label: 'Add (fails)', react: { ...HANDLER_REACT, handler: { prop: 'onClick', name: null } } }),
    ev('request', 2, 102, 1, { requestId: 'f1', url: 'http://localhost:5173/api/cart-fail' }),
    ev('response', 3, 130, 1, { requestId: 'f1', status: 500, statusText: 'Internal Server Error', body: { kind: 'json', text: '{"error":"Out of stock"}' } }),
    ev('error', 4, 135, null, { kind: 'rejection', message: "Cannot read properties of undefined (reading 'id')" }),
  ]);
  const [story] = engine.stories();
  expect(story.hasError).toBe(true);
  const byKind = (k: string) => story.steps.find((s) => s.kind === k)!;
  expect(byKind('response').bad).toBe(true);
  expect(byKind('error').bad).toBe(true);
  expect(byKind('error').tag).toBe('code');
  expect(byKind('error').confidence).toBe('probable');
  expect(byKind('request').bad).toBe(false);
  expect(byKind('action').bad).toBe(false);
});

test('a response with a failure (status 0) is bad; a 399 response is not', () => {
  const engine = createEngine();
  engine.push([
    ev('action', 1, 100, 1),
    ev('request', 2, 101, 1, { requestId: 'a' }),
    ev('request', 3, 102, 1, { requestId: 'b' }),
    ev('response', 4, 110, 1, { requestId: 'a', status: 0, statusText: '', failure: 'Failed to fetch' }),
    ev('response', 5, 111, 1, { requestId: 'b', status: 399 }),
  ]);
  const responses = engine.stories()[0].steps.filter((s) => s.kind === 'response');
  expect(responses.map((s) => s.bad)).toEqual([true, false]);
  expect(engine.stories()[0].hasError).toBe(true);
});

test('event with actionId null while a story is open → confidence "probable"', () => {
  const engine = createEngine();
  engine.push([ev('action', 1, 100, 1), ev('error', 2, 300, null, { kind: 'console', message: 'Something odd' })]);
  const [story] = engine.stories();
  expect(story.kind).toBe('action');
  expect(kinds(story)).toEqual(['action', 'error']);
  expect(story.steps[1].confidence).toBe('probable');
  expect(engine.stories().some((s) => s.kind === 'background')).toBe(false);
});

test('event with actionId null and no open story → background story, listed last', () => {
  const engine = createEngine();
  engine.push([ev('action', 1, 100, 1)]);
  engine.tick(100 + 1500);
  expect(engine.stories()[0].open).toBe(false);
  engine.push([ev('request', 2, 3100, null, { requestId: 'later', method: 'GET', url: 'http://localhost:5173/api/items' })]);
  engine.push([ev('action', 3, 5000, 3, { label: 'Crash' })]);
  const stories = engine.stories();
  expect(stories.map((s) => s.kind)).toEqual(['action', 'action', 'background']);
  const background = stories[2];
  expect(background.id).toBe('background');
  expect(kinds(background)).toEqual(['request']);
  expect(background.steps[0].requestId).toBe('later');
  expect(stories[1].steps.some((s) => s.kind === 'request')).toBe(false);
});

test('second action before settle closes the first story and opens another', () => {
  const engine = createEngine();
  engine.push([ev('action', 1, 100, 1, { label: 'One' }), ev('state', 2, 105, 1)]);
  expect(engine.stories()[0].open).toBe(true);
  engine.push([ev('action', 3, 400, 3, { label: 'Two' }), ev('error', 4, 410, null)]);
  const stories = engine.stories();
  expect(stories).toHaveLength(2);
  expect(stories.map((s) => s.open)).toEqual([true, false]);
  const [second, first] = stories;
  expect((second.steps[0].events[0] as Ev<'action'>).label).toBe('Two');
  expect((first.steps[0].events[0] as Ev<'action'>).label).toBe('One');
  expect(kinds(first)).toEqual(['action', 'state']);
  expect(kinds(second)).toEqual(['action', 'error']);
});

test('a response arriving after its story closed joins that story, not background', () => {
  const engine = createEngine();
  engine.push([ev('action', 1, 100, 1, { label: 'Slow' }), ev('request', 2, 101, 1, { requestId: 'slow' })]);
  // A second action closes the first story while its request is still pending.
  engine.push([ev('action', 3, 500, 3, { label: 'Next' })]);
  engine.tick(500 + 1500);
  expect(engine.stories().every((s) => !s.open)).toBe(true);
  engine.push([ev('response', 4, 9000, 1, { requestId: 'slow' })]);
  const stories = engine.stories();
  expect(stories.some((s) => s.kind === 'background')).toBe(false);
  const slow = stories.find((s) => (s.steps[0].events[0] as Ev<'action'>).label === 'Slow')!;
  expect(kinds(slow)).toEqual(['action', 'request', 'response']);
  expect(slow.steps[2].confidence).toBe('observed');
  expect(slow.open).toBe(false);
});

test('a response for story A arriving while story B is open joins A', () => {
  const engine = createEngine();
  engine.push([
    ev('action', 1, 100, 1, { label: 'A' }),
    // A request placed by timing (actionId null) is "probable"; its response keeps that confidence.
    ev('request', 2, 101, 1, { requestId: 'ra' }),
    ev('request', 3, 150, null, { requestId: 'rp' }),
    ev('action', 4, 300, 4, { label: 'B' }),
    ev('response', 5, 320, 1, { requestId: 'ra' }),
    ev('response', 6, 330, null, { requestId: 'rp' }),
  ]);
  const [b, a] = engine.stories();
  expect(b.open).toBe(true);
  expect(kinds(b)).toEqual(['action']);
  expect(kinds(a)).toEqual(['action', 'request', 'request', 'response', 'response']);
  expect(a.steps.filter((s) => s.kind === 'response').map((s) => [s.requestId, s.confidence])).toEqual([['ra', 'observed'], ['rp', 'probable']]);
});

test('a story with a pending request does not close on tick, however late', () => {
  const engine = createEngine();
  engine.push([ev('action', 1, 100, 1), ev('request', 2, 101, 1, { requestId: 'pending' })]);
  engine.tick(101 + 1500);
  engine.tick(101 + 3_600_000);
  expect(engine.stories()[0].open).toBe(true);
  engine.push([ev('response', 3, 101 + 3_600_001, 1, { requestId: 'pending' })]);
  engine.tick(101 + 3_600_001 + 1499);
  expect(engine.stories()[0].open).toBe(true);
  engine.tick(101 + 3_600_001 + 1500);
  expect(engine.stories()[0].open).toBe(false);
});

test('adjacent redraws merge into one step with both events; a state step between them prevents the merge', () => {
  const engine = createEngine();
  engine.push([
    ev('action', 1, 100, 1),
    ev('redraw', 2, 110, 1, { components: ['A'] }),
    ev('redraw', 3, 111, 1, { components: ['B'] }),
    ev('state', 4, 120, 1),
    ev('redraw', 5, 121, 1, { components: ['C'] }),
  ]);
  const [story] = engine.stories();
  expect(kinds(story)).toEqual(['action', 'redraw', 'state', 'redraw']);
  expect(story.steps[1].events.map((e) => e.id)).toEqual([2, 3]);
  expect(story.steps[3].events.map((e) => e.id)).toEqual([5]);
  expect(story.steps[1].t).toBe(110);
});

test('a merged redraw is "probable" when any of its events is', () => {
  const engine = createEngine();
  engine.push([ev('action', 1, 100, 1), ev('redraw', 2, 110, 1), ev('redraw', 3, 111, null)]);
  const [story] = engine.stories();
  expect(kinds(story)).toEqual(['action', 'redraw']);
  expect(story.steps[1].events).toHaveLength(2);
  expect(story.steps[1].confidence).toBe('probable');
});

test('navigation with no open story opens a navigation story; inside an action story it is a step', () => {
  const engine = createEngine();
  engine.push([ev('navigation', 1, 100, null, { via: 'popstate' })]);
  let stories = engine.stories();
  expect(stories).toHaveLength(1);
  expect(stories[0]).toMatchObject({ kind: 'navigation', startedAt: 100, open: true, url: 'http://localhost:5173/products/82' });
  expect(kinds(stories[0])).toEqual(['navigation']);
  expect(stories[0].steps[0]).toMatchObject({ tag: 'page', confidence: 'observed' });

  engine.push([ev('action', 2, 2000, 2, { label: 'Go to product 82' }), ev('navigation', 3, 2001, 2)]);
  stories = engine.stories();
  expect(stories.map((s) => s.kind)).toEqual(['action', 'navigation']);
  expect(kinds(stories[0])).toEqual(['action', 'navigation']);
  expect(stories[0].steps[1]).toMatchObject({ tag: 'page', confidence: 'observed' });
});

test('page event opens a load story and page() returns it', () => {
  const engine = createEngine();
  expect(engine.page()).toBe(null);
  const page = ev('page', 1, 100, null, { url: 'http://localhost:5173/?poll=1' });
  engine.push([page, ev('redraw', 2, 120, null, { mounted: ['App'] })]);
  expect(engine.page()).toEqual(page);
  const stories = engine.stories();
  expect(stories).toHaveLength(1);
  expect(stories[0]).toMatchObject({ kind: 'load', startedAt: 100, open: true, hasError: false, url: 'http://localhost:5173/?poll=1' });
  expect(kinds(stories[0])).toEqual(['redraw']);

  // A later page event (reload) replaces page() and closes the earlier load story.
  const reload = ev('page', 1, 5000, null, { react: null });
  engine.push([reload, ev('request', 2, 5010, null, { requestId: 'x' })]);
  expect(engine.page()).toEqual(reload);
  expect(engine.stories().map((s) => [s.kind, s.open])).toEqual([['load', true], ['load', false]]);
});

// Plan-silent choice: the recorder also sends a `page` event when recording starts on a page that was
// already open (panel opened, Resume). Nothing loaded then, so a load story that never gets a step is
// not listed, and is dropped when it closes.
test('a load story with no steps is not listed, and is dropped when it closes', () => {
  const engine = createEngine();
  engine.push([ev('page', 1, 100, null)]);
  expect(engine.page()).not.toBe(null);
  expect(engine.stories()).toEqual([]);
  engine.push([ev('action', 2, 300, 2)]);
  expect(engine.stories().map((s) => s.kind)).toEqual(['action']);
  engine.tick(300 + 1500);
  // The empty load story does not come back and does not take a place among the 50.
  expect(engine.stories().map((s) => s.kind)).toEqual(['action']);
  // An event with actionId null after everything settled goes to background, not to the dropped load story.
  engine.push([ev('error', 3, 9000, null)]);
  expect(engine.stories().map((s) => s.kind)).toEqual(['action', 'background']);
});

// Plan-silent choice (docs/capture-proof.md): clicking a submit button emits a click and then a submit
// in the same task; the request carries the submit's id. One story, not two.
test('a submit right after a click (same moment, nothing else happened) joins the click\'s story', () => {
  const engine = createEngine();
  const submitReact = { component: 'ProductCard', componentPath: ['ProductCard'], handler: { prop: 'onSubmit', name: 'handleLogin' }, location: null };
  engine.push([
    ev('action', 1, 100, 1, { kind: 'click', label: 'Log in' }),
    ev('action', 2, 100, 2, { kind: 'submit', label: 'Log in', tag: 'form', react: submitReact }),
    ev('request', 3, 101, 2, { requestId: 'login', url: 'http://localhost:5173/api/login' }),
    ev('response', 4, 130, 2, { requestId: 'login' }),
  ]);
  const stories = engine.stories();
  expect(stories).toHaveLength(1);
  expect(kinds(stories[0])).toEqual(['action', 'action', 'handler', 'request', 'response']);
  expect(stories[0].steps.map((s) => (s.events[0] as { kind?: string }).kind ?? null).slice(0, 3)).toEqual(['click', 'submit', 'submit']);
  expect(confidences(stories[0]).every((c) => c === 'observed')).toBe(true);
});

test('pressing Enter in a form field: enter, the browser\'s click on the submit button and submit form one story', () => {
  const engine = createEngine();
  engine.push([
    ev('action', 1, 100, 1, { kind: 'enter', label: 'Email', tag: 'input' }),
    ev('action', 2, 100, 2, { kind: 'click', label: 'Log in' }),
    ev('action', 3, 101, 3, { kind: 'submit', label: 'Log in', tag: 'form' }),
    ev('request', 4, 102, 3, { requestId: 'login' }),
  ]);
  const stories = engine.stories();
  expect(stories).toHaveLength(1);
  expect(kinds(stories[0])).toEqual(['action', 'action', 'action', 'request']);
});

test('a submit after the click story already did something, or more than 100 ms later, opens its own story', () => {
  const engine = createEngine();
  engine.push([ev('action', 1, 100, 1, { kind: 'click' }), ev('request', 2, 101, 1, { requestId: 'q' }), ev('action', 3, 102, 3, { kind: 'submit' })]);
  expect(engine.stories()).toHaveLength(2);
  const other = createEngine();
  other.push([ev('action', 1, 100, 1, { kind: 'click' }), ev('action', 2, 201, 2, { kind: 'submit' })]);
  expect(other.stories()).toHaveLength(2);
  const twoClicks = createEngine();
  twoClicks.push([ev('action', 1, 100, 1, { kind: 'click' }), ev('action', 2, 100, 2, { kind: 'click' })]);
  expect(twoClicks.stories()).toHaveLength(2);
});

test('the 51st story drops the oldest closed one; background is kept', () => {
  const engine = createEngine();
  engine.push([ev('error', 1, 10, null, { message: 'before any action' })]);
  for (let i = 0; i < 51; i++) {
    const id = 100 + i;
    engine.push([ev('action', id, 1000 + i * 10_000, id, { label: `Action ${i}` })]);
    engine.tick(1000 + i * 10_000 + 1500);
  }
  const stories = engine.stories();
  expect(stories).toHaveLength(51);
  expect(stories[50].kind).toBe('background');
  const labels = stories.slice(0, 50).map((s) => (s.steps[0].events[0] as Ev<'action'>).label);
  expect(labels[0]).toBe('Action 50');
  expect(labels[49]).toBe('Action 1');
  expect(labels).not.toContain('Action 0');
});

test('maxStories and settleMs options are honoured', () => {
  const engine = createEngine({ maxStories: 2, settleMs: 100 });
  engine.push([ev('action', 1, 0, 1)]);
  engine.tick(99);
  expect(engine.stories()[0].open).toBe(true);
  engine.tick(100);
  expect(engine.stories()[0].open).toBe(false);
  engine.push([ev('action', 2, 1000, 2), ev('action', 3, 2000, 3)]);
  expect(engine.stories().map((s) => s.steps[0].events[0].id)).toEqual([3, 2]);
});

test('steps are ordered by t then id even when pushed out of order', () => {
  const engine = createEngine();
  engine.push([ev('action', 1, 100, 1)]);
  engine.push([ev('state', 5, 130, 1), ev('request', 3, 120, 1, { requestId: 'z' })]);
  engine.push([ev('error', 4, 120, 1), ev('redraw', 2, 110, 1)]);
  const [story] = engine.stories();
  expect(story.steps.map((s) => s.events[0].id)).toEqual([1, 2, 3, 4, 5]);
  expect(kinds(story)).toEqual(['action', 'redraw', 'request', 'error', 'state']);
  const ts = story.steps.map((s) => s.t);
  expect([...ts].sort((a, b) => a - b)).toEqual(ts);
});

test('clear() empties stories and keeps page()', () => {
  const engine = createEngine();
  const page = ev('page', 1, 100, null);
  engine.push([page, ev('redraw', 2, 110, null), ...addOk(1000, 3)]);
  engine.tick(5000);
  engine.push([ev('error', 20, 9000, null)]);
  expect(engine.stories().length).toBeGreaterThan(1);
  engine.clear();
  expect(engine.stories()).toEqual([]);
  expect(engine.page()).toEqual(page);
  // Recording goes on after clear().
  engine.push([ev('action', 30, 10_000, 30)]);
  expect(engine.stories().map((s) => s.kind)).toEqual(['action']);
});

test('event ids restart after a reload: a new page event does not route new events into old stories', () => {
  const engine = createEngine();
  engine.push([ev('action', 2, 100, 2, { label: 'Before reload' })]);
  engine.tick(2000);
  // Same ids again in the new document.
  engine.push([ev('page', 1, 3000, null), ev('action', 2, 4000, 2, { label: 'After reload' }), ev('state', 3, 4001, 2)]);
  const stories = engine.stories();
  const after = stories.find((s) => (s.steps[0]?.events[0] as Ev<'action'>)?.label === 'After reload')!;
  const before = stories.find((s) => (s.steps[0]?.events[0] as Ev<'action'>)?.label === 'Before reload')!;
  expect(kinds(after)).toEqual(['action', 'state']);
  expect(kinds(before)).toEqual(['action']);
});

test('stories() returns the same array while nothing changed', () => {
  const engine = createEngine();
  engine.push(addOk(1000));
  const first = engine.stories();
  expect(engine.stories()).toBe(first);
  engine.tick(1001);
  expect(engine.stories()).toBe(first);
  engine.tick(10_000);
  expect(engine.stories()).not.toBe(first);
});

// --- Pages that poll: events that are only "probably related" must not keep a story open. ---

const ping = (id: number, t: number, requestId: string): RawEvent[] => [
  ev('request', id, t, null, { requestId, method: 'GET', url: 'http://localhost:5173/api/ping' }),
  ev('response', id + 1, t + 10, null, { requestId }),
  ev('redraw', id + 2, t + 12, null),
];

test('on a page that polls every second, an action story still closes 1500 ms after its last own event, and later polls go to background', () => {
  const engine = createEngine();
  engine.push(addOk(1000));                 // last event carrying the action id: the response at 1040
  engine.push(ping(20, 1500, 'p1'));        // inside the window: joins as "probably related"
  engine.push(ping(30, 2500, 'p2'));        // still inside the window (2540)
  engine.tick(2539);
  expect(engine.stories()[0].open).toBe(true);
  engine.tick(2540);
  expect(engine.stories()[0].open).toBe(false);
  engine.push(ping(40, 3500, 'p3'));
  engine.push(ping(50, 4500, 'p4'));
  const [story, background] = engine.stories();
  expect(story.kind).toBe('action');
  expect(story.steps.filter((s) => s.requestId?.startsWith('p')).map((s) => s.requestId)).toEqual(['p1', 'p1', 'p2', 'p2']);
  expect(story.steps.filter((s) => s.requestId?.startsWith('p')).every((s) => s.confidence === 'probable')).toBe(true);
  expect(background.kind).toBe('background');
  expect(background.steps.filter((s) => s.kind === 'request').map((s) => s.requestId)).toEqual(['p3', 'p4']);
});

test('an event with actionId null that arrives after the action story should have settled goes to background even before any tick', () => {
  const engine = createEngine();
  engine.push(addOk(1000));
  engine.push(ping(20, 2600, 'p1'));        // 1040 + 1500 = 2540 has passed; no tick was called
  const [story, background] = engine.stories();
  expect(story.open).toBe(false);
  expect(story.steps.some((s) => s.requestId === 'p1')).toBe(false);
  expect(background.steps.map((s) => s.kind)).toEqual(['request', 'response', 'redraw']);
});

test('a "probably related" request that never gets an answer does not hold an action story open', () => {
  const engine = createEngine();
  engine.push(addOk(1000));
  engine.push([ev('request', 20, 1200, null, { requestId: 'hang', method: 'GET', url: 'http://localhost:5173/api/long-poll' })]);
  engine.tick(2540);
  const [story] = engine.stories();
  expect(story.open).toBe(false);
  expect(story.steps.some((s) => s.requestId === 'hang' && s.confidence === 'probable')).toBe(true);
});

test('a load story closes no later than 10 s after it opened, however busy the page stays', () => {
  const engine = createEngine();
  engine.push([ev('page', 1, 0, null)]);
  for (let i = 0; i < 12; i++) engine.push(ping(10 + i * 10, 500 + i * 1000, `p${i}`));   // a poll every second
  const [load, background] = engine.stories();
  expect(load.kind).toBe('load');
  expect(load.open).toBe(false);
  expect(load.steps.filter((s) => s.kind === 'request').map((s) => s.requestId)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9']);
  expect(background.steps.filter((s) => s.kind === 'request').map((s) => s.requestId)).toEqual(['p10', 'p11']);
  const idle = createEngine();
  idle.push([ev('page', 1, 0, null), ev('request', 2, 100, null, { requestId: 'hang' })]);
  idle.tick(9_999);
  expect(idle.stories()[0].open).toBe(true);
  idle.tick(10_000);
  expect(idle.stories()[0].open).toBe(false);
});

test('a response whose request is unknown (its story was dropped, or recording started mid-request) goes to background', () => {
  const engine = createEngine();
  engine.push([ev('action', 1, 100, 1), ev('response', 2, 200, null, { requestId: 'never-seen' })]);
  const [story, background] = engine.stories();
  expect(kinds(story)).toEqual(['action']);
  expect(kinds(background)).toEqual(['response']);
});

test('an open story with nothing in it yet does not take one of the 50 places', () => {
  const engine = createEngine();
  for (let i = 0; i < 50; i++) {
    const id = 100 + i;
    engine.push([ev('action', id, 1000 + i * 10_000, id, { label: `Action ${i}` })]);
    engine.tick(1000 + i * 10_000 + 1500);
  }
  engine.push([ev('page', 900, 600_000, null)]);          // opens an empty load story
  expect(engine.stories()).toHaveLength(50);
});
