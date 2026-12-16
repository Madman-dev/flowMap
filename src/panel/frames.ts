// Which stack frames are worth showing: the site's own code, not libraries, React or this extension.
import type { RawEvent, RawLocation } from '../shared/events';
import { parseStack, type Frame } from '../shared/stack';
import type { Step } from './story/types';

const HIDDEN = /node_modules|^chrome-extension:|^moz-extension:|\/@(react-refresh|vite)\b|\/(react|react-dom|scheduler)([._-][^/?#]*)?([?#].*)?$/i;

export function isOwnFrame(frame: Frame): boolean {
  return !HIDDEN.test(frame.url);
}

/** The frames of a V8 stack string that belong to the site itself, innermost first. */
export function ownFrames(stack: string | null | undefined): Frame[] {
  return parseStack(stack ?? '').filter(isOwnFrame);
}

export function frameLocation(frame: Frame): RawLocation {
  return { url: frame.url, line: frame.line, column: frame.column, original: false };
}

/** Where a step happened in the code, when it says so: a named handler, or the first own frame of a crash. */
export function stepLocationSource(step: Step): RawLocation | null {
  const ev: RawEvent | undefined = step.events[0];
  if (!ev) return null;
  if (step.kind === 'handler' && ev.type === 'action') return ev.react?.handler?.name ? ev.react.location : null;
  if (step.kind === 'error' && ev.type === 'error' && ev.kind !== 'console') {
    const first = ownFrames(ev.stack)[0];
    return first ? frameLocation(first) : null;
  }
  return null;
}
