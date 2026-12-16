// All interface text of the panel, in English, kept in one place so another language can be added
// later. Written for a reader with no CS background. The step sentences and detail lines are pure
// functions of a Step, so they can be tested without a browser.
import type { RawEvent } from '../shared/events';
import { maskUrl } from './mask';
import type { Step, Story, Tag } from './story/types';

type Ev<T extends RawEvent['type']> = Extract<RawEvent, { type: T }>;

export const S = {
  appName: 'Action Flow',

  badgeFull: 'Full detail',
  badgeFullNote: 'This page\'s code is readable, so most steps can be named.',
  badgeLimited: 'Limited detail — this site\'s code is compressed',
  badgeLimitedPlain: 'Limited detail',
  badgeLimitedNote: 'Function and component names were shortened by the site, so some steps can\'t be named.',
  badgeNoReact: 'This page doesn\'t use React, so component steps aren\'t available.',

  pause: 'Pause',
  resume: 'Resume',
  clear: 'Clear',
  pausedBanner: 'Paused',
  pausedNote: 'New actions are not being recorded.',

  connecting: 'Connecting to the page…',
  needsReload: 'Reload this page once so Action Flow can start listening.',
  reloadPage: 'Reload page',
  unsupported: 'Action Flow can\'t run on this kind of page.',
  empty: 'Do something on the page, like clicking a button, and its story will appear here.',

  recentActions: 'Recent actions',
  hadError: 'This action had an error',
  stillListening: 'still listening',
  timelineHeading: 'What happened',
  stepsHeading: 'Step by step',
  noSteps: 'Nothing has happened in this action yet.',

  probablyRelated: 'probably related',
  probablyRelatedHelp: 'Action Flow is not certain this step was caused by your action. It happened while the action was still going on.',
  problem: 'Problem:',

  showValue: 'Show',
  hideValue: 'Hide',
  maskedValue: '••••••',
  expand: 'Show details',
  collapse: 'Hide details',
  openLarger: 'Open larger',
  closeLarger: 'Close',

  explainHeading: 'What does this mean?',
  chainHeading: 'Functions that led here',
  chainHelp: 'The function that did the work comes first, then the one that called it, and so on.',
  chainEmpty: 'No functions from this site\'s own code were found.',
  anonymousFunction: '(unnamed function)',
  moreItems: (n: number) => `… ${n} more`,
  emptyObject: '{}',
  emptyList: '[]',

  tagLabels: { you: 'you', page: 'page', code: 'code', data: 'data', network: 'network' } as Record<Tag, string>,

  sections: {
    address: 'Address',
    query: 'Values in the address',
    headers: 'Headers',
    body: 'Body',
    failure: 'What went wrong',
    changes: 'Saved data',
    element: 'Element',
    components: 'Components',
    handler: 'Handler',
    redrawn: 'Components redrawn',
    newOnScreen: 'Components that appeared',
    navigation: 'Address change',
    error: 'Error',
  },
  stepsCount: (n: number) => `${n} ${n === 1 ? 'step' : 'steps'}`,
  stepNumber: (n: number) => `Step ${n}`,
  fallbackName: 'value',
  showHidden: (key: string) => `Show hidden ${key}`,
  hideShown: (key: string) => `Hide ${key} again`,
  bodyNotCaptured: (reason: string | undefined) => {
    const why = { binary: 'it is a file or image', stream: 'it is a continuous stream', 'too-large': 'it is larger than 100 KB', unreadable: 'it could not be read' }[reason ?? 'unreadable'] ?? 'it could not be read';
    return `Body not captured: ${why}`;
  },
  noBody: 'No body.',
  bodyTruncated: 'Showing the first 100 KB.',
  stateValue: (index: number) => `Saved value ${index + 1}`,
  before: 'before',
  after: 'after',
  groupObject: (n: number) => `${n} ${n === 1 ? 'field' : 'fields'}`,
  groupList: (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`,
};

// ---------------------------------------------------------------------------------------------

/** `/api/cart?x=1` of an address; the input itself when it is not a full address. */
export function pathOf(url: string | undefined): string {
  if (!url) return '';
  try { const u = new URL(url); return maskUrl(u.pathname + u.search); } catch { return maskUrl(url); }
}

function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try { return new URL(url).origin; } catch { return null; }
}

function actionOf(step: Step): Ev<'action'> | null {
  const ev = step.events[0];
  return ev && ev.type === 'action' ? ev : null;
}

function actionSentence(kind: Ev<'action'>['kind'], label: string): string {
  switch (kind) {
    case 'submit': return `You submitted "${label}"`;
    case 'enter': return `You pressed Enter in "${label}"`;
    case 'change': return `You changed "${label}"`;
    default: return `You clicked "${label}"`;
  }
}

export function stepSentence(step: Step): string {
  const ev = step.events[0];
  switch (step.kind) {
    case 'action': {
      const a = actionOf(step);
      return a ? actionSentence(a.kind, a.label) : 'You did something';
    }
    case 'handler': return 'This function ran';
    case 'state': return 'Saved data changed';
    case 'redraw': return 'The screen updated';
    case 'request': return 'A request was sent';
    case 'response': {
      const r = ev as Ev<'response'>;
      if (r.failure) return 'The request never got an answer';
      return r.status >= 400 ? 'The server said no' : 'The server answered';
    }
    case 'navigation': return 'The page address changed';
    case 'error': return (ev as Ev<'error'>).kind === 'console' ? 'An error was logged' : 'The code crashed here';
  }
}

/** The message a failed response's body carries in its `error` or `message` field, if any. */
function bodyMessage(body: Ev<'response'>['body']): string | null {
  if (body.kind !== 'json' || typeof body.text !== 'string') return null;
  try {
    const data: unknown = JSON.parse(body.text);
    if (!data || typeof data !== 'object') return null;
    for (const key of ['error', 'message']) {
      const v = (data as Record<string, unknown>)[key];
      if (typeof v === 'string' && v !== '') return v;
      if (v && typeof v === 'object' && typeof (v as { message?: unknown }).message === 'string') return (v as { message: string }).message;
    }
  } catch { /* cut off or not JSON */ }
  return null;
}

/** The one-line technical detail of a step. `pageUrl` (the address of the page being recorded) lets
 *  a request to the same site show only its path; to another site it shows the whole address. */
export function stepDetail(step: Step, pageUrl?: string): string {
  const ev = step.events[0];
  switch (step.kind) {
    case 'action': {
      const a = actionOf(step);
      if (!a) return '';
      return a.react?.component ? `${a.tag} in ${a.react.component}` : a.tag;
    }
    case 'handler': {
      const a = actionOf(step);
      const h = a?.react?.handler;
      if (!a || !h) return '';
      if (h.name) return `${h.name}()`;
      const event = h.prop.replace(/^on/, '').toLowerCase();
      const component = a.react?.component ?? a.react?.componentPath[0] ?? null;
      return component ? `a ${event} handler in ${component}` : `a ${event} handler`;
    }
    case 'state': {
      const s = ev as Ev<'state'>;
      if (s.changes.length === 1) return `${s.component}: ${s.changes[0].before.summary} → ${s.changes[0].after.summary}`;
      return `${s.component}: ${s.changes.length} values changed`;
    }
    case 'redraw': {
      const names = new Set<string>();
      for (const e of step.events) if (e.type === 'redraw') for (const c of e.components) names.add(c);
      return `${names.size} ${names.size === 1 ? 'component' : 'components'} redrawn`;
    }
    case 'request': {
      const r = ev as Ev<'request'>;
      const sameSite = originOf(r.url) === originOf(pageUrl) || originOf(pageUrl) === null || originOf(r.url) === null;
      return `${r.method} ${sameSite ? pathOf(r.url) : maskUrl(r.url)}`;
    }
    case 'response': {
      const r = ev as Ev<'response'>;
      if (r.failure) return r.failure;
      if (r.status >= 400) return `${r.status} · ${bodyMessage(r.body) ?? r.statusText}`;
      return `${r.status} · ${r.durationMs} ms`;
    }
    case 'navigation': {
      const n = ev as Ev<'navigation'>;
      return `${pathOf(n.from)} → ${pathOf(n.to)}`;
    }
    case 'error': return (ev as Ev<'error'>).message;
  }
}

/** `detail` followed by where in the code it happened. */
export function withLocation(detail: string, loc: { file: string; line: number } | null | undefined): string {
  return loc ? `${detail} · ${loc.file}:${loc.line}` : detail;
}

export function storyTitle(story: Story): string {
  if (story.kind === 'background') return 'Background activity';
  if (story.kind === 'load') return `Opened ${pathOf(story.url)}`;
  if (story.kind === 'navigation') return `Went to ${pathOf(story.url)}`;
  const first = story.steps.find((s) => s.kind === 'action');
  if (!first) return 'Action';
  const sentence = stepSentence(first).replace(/^You /, '');
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}
