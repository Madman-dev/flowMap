// The story engine: groups raw events into stories. Pure: no clock, no timers, no DOM; time comes
// only from event `t` and from tick(now).
//
// Routing, in order (see the plan's "Engine rules"):
//   page      → remembered; closes the open story and opens a `load` story.
//   action    → closes the open story and opens an `action` story (action step, then a handler step
//               when React named a handler). Exception: a `submit` right after a click, or the
//               browser's click right after Enter in a field, joins that story (see isFollowUp).
//   response  → the story holding its request, with the request's confidence, even if closed;
//               a response whose request is unknown goes to `background`.
//   other     → the story of its actionId ('observed'), even if closed; else the open story
//               ('probable' in an action story, 'observed' in a load or navigation story); else a
//               navigation opens a `navigation` story; else the single `background` story.
//
// Staying open (so a page that polls cannot keep a story open for ever):
//   - In an action story only the story's own events count: those carrying its action id, and the
//     responses to those requests. "Probably related" events join while it is open but neither
//     reset its settle clock nor hold it open while a request of theirs is pending.
//   - A load or navigation story closes no later than MAX_OPEN_MS after it opened.
//   - An event that would join the open story by timing alone first checks whether that story has
//     already settled at the event's own time, so routing does not depend on when tick() ran.
import type { Confidence, RawEvent } from '../../shared/events';
import type { Step, StepKind, Story, Tag } from './types';

export interface Engine {
  push(events: RawEvent[]): void;
  tick(now: number): void;
  stories(): Story[];
  page(): Extract<RawEvent, { type: 'page' }> | null;
  clear(): void;
}

type PageEvent = Extract<RawEvent, { type: 'page' }>;
type ActionEvent = Extract<RawEvent, { type: 'action' }>;

/** How close (ms) a submit must follow the click that caused it to count as the same action. */
const FOLLOW_UP_MS = 100;

/** The longest (ms) a load or navigation story stays open, whatever the page keeps doing. */
const MAX_OPEN_MS = 10_000;

const TAGS: Record<StepKind, Tag> = {
  action: 'you',
  handler: 'code',
  state: 'data',
  redraw: 'page',
  request: 'network',
  response: 'network',
  navigation: 'page',
  error: 'code',
};

interface Item {
  ev: RawEvent;
  confidence: Confidence;
  seq: number;        // arrival order inside the engine: last tie-breaker, and the step id
  handler: boolean;   // the handler step derived from an action event
}

interface Internal {
  id: string;
  kind: Story['kind'];
  startedAt: number;
  url?: string;
  open: boolean;
  items: Item[];
  pending: Set<string>;   // request ids without a response
  lastT: number;
  lastAction: ActionEvent | null;
  cache: Story | null;
}

export function createEngine(opts?: { settleMs?: number; maxStories?: number }): Engine {
  const settleMs = opts?.settleMs ?? 1500;
  const maxStories = opts?.maxStories ?? 50;

  let list: Internal[] = [];                 // non-background stories, oldest first
  let background: Internal | null = null;
  let current: Internal | null = null;       // the open non-background story, if any
  let pageEvent: PageEvent | null = null;
  // Event ids restart with each document, so action ids are only looked up within the current one.
  const byAction = new Map<number, Internal>();
  const byRequest = new Map<string, { story: Internal; confidence: Confidence }>();
  let seq = 0;
  let storyCount = 0;
  let cached: Story[] | null = null;

  function touch(story: Internal): void {
    story.cache = null;
    cached = null;
  }

  function newStory(kind: Story['kind'], startedAt: number, url?: string): Internal {
    const story: Internal = {
      id: kind === 'background' ? 'background' : `s${++storyCount}`,
      kind,
      startedAt,
      url,
      open: true,
      items: [],
      pending: new Set(),
      lastT: startedAt,
      lastAction: null,
      cache: null,
    };
    cached = null;
    if (kind === 'background') return story;
    list.push(story);
    current = story;
    dropOverflow();
    return story;
  }

  function forget(story: Internal): void {
    for (const [id, s] of byAction) if (s === story) byAction.delete(id);
    for (const [id, entry] of byRequest) if (entry.story === story) byRequest.delete(id);
  }

  /** At most maxStories listed stories (one with no steps yet is not listed); the oldest closed one goes first. */
  function dropOverflow(): void {
    while (list.filter((s) => s.items.length > 0).length > maxStories) {
      const index = list.findIndex((s) => !s.open);
      if (index < 0) return;
      forget(list[index]);
      list.splice(index, 1);
      cached = null;
    }
  }

  /** Closes the open story. A story that never got a step (a `page` event sent because recording
   *  started on an already-open page) has nothing to show and is dropped. */
  function closeCurrent(): void {
    const story = current;
    if (!story) return;
    current = null;
    story.open = false;
    touch(story);
    if (story.items.length === 0) {
      forget(story);
      list = list.filter((s) => s !== story);
    }
  }

  function add(story: Internal, ev: RawEvent, confidence: Confidence, handler = false): void {
    story.items.push({ ev, confidence, seq: ++seq, handler });
    // In an action story, "probably related" events never keep the story open.
    const counts = !(story.kind === 'action' && confidence === 'probable');
    if (counts && ev.t > story.lastT) story.lastT = ev.t;
    if (story.kind === 'background') story.open = true;
    if (ev.type === 'request') {
      if (counts) story.pending.add(ev.requestId);
      byRequest.set(ev.requestId, { story, confidence });
    }
    if (story.items.length === 1 && story.kind !== 'background') dropOverflow();
    if (ev.type === 'action') story.lastAction = ev;
    touch(story);
  }

  /** A submit caused by the click just before it (or the click the browser makes on a form's
   *  submit button after Enter in a field) belongs to the same story, as long as that story has
   *  nothing but actions in it yet. */
  function isFollowUp(story: Internal | null, action: ActionEvent): story is Internal {
    if (!story || story.kind !== 'action' || !story.open || !story.lastAction) return false;
    if (!story.items.every((i) => i.ev.type === 'action')) return false;
    if (action.t - story.lastAction.t > FOLLOW_UP_MS || action.t < story.lastAction.t) return false;
    return action.kind === 'submit' || (action.kind === 'click' && story.lastAction.kind === 'enter');
  }

  function onAction(ev: ActionEvent): void {
    let story: Internal;
    if (isFollowUp(current, ev)) {
      story = current;
    } else {
      closeCurrent();
      story = newStory('action', ev.t);
    }
    byAction.set(ev.id, story);
    add(story, ev, 'observed');
    if (ev.react?.handler) add(story, ev, 'observed', true);
  }

  function onOther(ev: RawEvent): void {
    if (ev.type === 'response') {
      const entry = byRequest.get(ev.requestId);
      if (entry) {
        byRequest.delete(ev.requestId);
        entry.story.pending.delete(ev.requestId);
        add(entry.story, ev, entry.confidence);
        return;
      }
      add((background ??= newStory('background', ev.t)), ev, 'observed');
      return;
    }
    let story: Internal | undefined;
    let confidence: Confidence;
    const owner = ev.actionId === null ? undefined : byAction.get(ev.actionId);
    if (!owner && current && settled(current, ev.t)) closeCurrent();
    if (owner) {
      story = owner;
      confidence = 'observed';
    } else if (current) {
      story = current;
      confidence = current.kind === 'action' ? 'probable' : 'observed';
    } else if (ev.type === 'navigation') {
      story = newStory('navigation', ev.t, ev.to);
      confidence = 'observed';
    } else {
      story = background ??= newStory('background', ev.t);
      confidence = 'observed';
    }
    add(story, ev, confidence);
  }

  function push(events: RawEvent[]): void {
    for (const ev of events) {
      if (!ev || typeof ev !== 'object') continue;
      if (ev.type === 'page') {
        pageEvent = ev;
        closeCurrent();
        byAction.clear();
        newStory('load', ev.t, ev.url);
      } else if (ev.type === 'action') {
        onAction(ev);
      } else {
        onOther(ev);
      }
    }
  }

  function settled(story: Internal, now: number): boolean {
    if ((story.kind === 'load' || story.kind === 'navigation') && now - story.startedAt >= MAX_OPEN_MS) return true;
    return story.pending.size === 0 && now - story.lastT >= settleMs;
  }

  function tick(now: number): void {
    if (current && settled(current, now)) closeCurrent();
    if (background && background.open && settled(background, now)) {
      background.open = false;
      touch(background);
    }
  }

  function compare(a: Item, b: Item): number {
    return a.ev.t - b.ev.t || a.ev.id - b.ev.id || Number(a.handler) - Number(b.handler) || a.seq - b.seq;
  }

  function isBad(ev: RawEvent): boolean {
    if (ev.type === 'error') return true;
    if (ev.type === 'response') return ev.status >= 400 || !!ev.failure;
    return false;
  }

  function build(story: Internal): Story {
    if (story.cache) return story.cache;
    story.items.sort(compare);
    const steps: Step[] = [];
    for (const item of story.items) {
      const kind: StepKind = item.handler ? 'handler' : (item.ev.type as StepKind);
      const previous = steps[steps.length - 1];
      if (kind === 'redraw' && previous?.kind === 'redraw') {
        previous.events.push(item.ev);
        if (item.confidence === 'probable') previous.confidence = 'probable';
        continue;
      }
      const step: Step = {
        id: `${story.id}-${item.seq}${item.handler ? 'h' : ''}`,
        kind,
        tag: TAGS[kind],
        t: item.ev.t,
        confidence: item.confidence,
        bad: !item.handler && isBad(item.ev),
        source: 'browser',
        events: [item.ev],
      };
      if (item.ev.type === 'request' || item.ev.type === 'response') step.requestId = item.ev.requestId;
      steps.push(step);
    }
    const built: Story = {
      id: story.id,
      kind: story.kind,
      startedAt: story.startedAt,
      open: story.open,
      hasError: steps.some((s) => s.bad),
      steps,
    };
    if (story.url !== undefined) built.url = story.url;
    story.cache = built;
    return built;
  }

  function stories(): Story[] {
    if (cached) return cached;
    const out: Story[] = [];
    for (let i = list.length - 1; i >= 0; i--) if (list[i].items.length > 0) out.push(build(list[i]));
    if (background && background.items.length > 0) out.push(build(background));
    cached = out;
    return out;
  }

  function clear(): void {
    list = [];
    background = null;
    current = null;
    byAction.clear();
    byRequest.clear();
    cached = null;
  }

  return { push, tick, stories, page: () => pageEvent, clear };
}
