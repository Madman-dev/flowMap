// Builds Steps from raw events for the strings and glossary tests.
import type { RawEvent } from '../../src/shared/events';
import type { Step, StepKind, Story, Tag } from '../../src/panel/story/types';

type Ev<T extends RawEvent['type']> = Extract<RawEvent, { type: T }>;

const TAGS: Record<StepKind, Tag> = { action: 'you', handler: 'code', state: 'data', redraw: 'page', request: 'network', response: 'network', navigation: 'page', error: 'code' };

export function step(kind: StepKind, events: RawEvent[], extra: Partial<Step> = {}): Step {
  return { id: 's-1', kind, tag: TAGS[kind], t: 1000, confidence: 'observed', bad: false, source: 'browser', events, ...extra };
}
const base = { id: 1, t: 1000, actionId: null };

const REACT = { component: 'ProductCard', componentPath: ['Button', 'ProductCard'], handler: { prop: 'onClick', name: 'handleAddToCart' as string | null }, location: null };

export function actionStep(fields: Partial<Ev<'action'>> = {}): Step {
  return step('action', [{ ...base, type: 'action', kind: 'click', label: 'Add to cart', tag: 'button', react: { ...REACT }, ...fields }]);
}
export function handlerStep(handler: { prop: string; name: string | null }, component: string | null = 'ProductCard'): Step {
  const react = component === null ? null : { ...REACT, component, handler };
  return step('handler', [{ ...base, type: 'action', kind: 'click', label: 'Add to cart', tag: 'button', react: react ?? { ...REACT, component: null, componentPath: [], handler } }]);
}
export function stateStep(changes: { index: number; before: string; after: string }[], component = 'ProductCard'): Step {
  return step('state', [{ ...base, type: 'state', component, componentPath: [component], changes: changes.map((c) => ({ index: c.index, before: { summary: c.before, data: c.before }, after: { summary: c.after, data: c.after } })) }]);
}
export function redrawStep(components: string[]): Step {
  return step('redraw', [{ ...base, type: 'redraw', components, mounted: [] }]);
}
export function requestStep(fields: Partial<Ev<'request'>> = {}): Step {
  return step('request', [{ ...base, type: 'request', requestId: 'r1', api: 'fetch', method: 'POST', url: 'http://localhost:5173/api/cart', headers: {}, body: { kind: 'none' }, stack: '', ...fields }]);
}
export function responseStep(fields: Partial<Ev<'response'>> = {}): Step {
  return step('response', [{ ...base, type: 'response', requestId: 'r1', status: 200, statusText: 'OK', durationMs: 20, headers: {}, body: { kind: 'none' }, failure: null, ...fields }]);
}
export function navigationStep(from: string, to: string): Step {
  return step('navigation', [{ ...base, type: 'navigation', from, to, via: 'pushState' }]);
}
export function errorStep(kind: Ev<'error'>['kind'], message: string): Step {
  return step('error', [{ ...base, type: 'error', kind, message, stack: null }]);
}
export function story(kind: Story['kind'], steps: Step[], url?: string): Story {
  return { id: 'st-1', kind, startedAt: 1000, open: false, hasError: false, steps, ...(url ? { url } : {}) };
}
