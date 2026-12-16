// Small helpers shared by the recorder modules. Everything here is failure-proof:
// a recorder problem must never reach the page.
import type { RawEvent } from '../shared/events';

/** RawEvent without id and t, kept per variant (the plain Omit<RawEvent, ...> collapses the union). */
export type EmitInput = RawEvent extends infer E ? (E extends RawEvent ? Omit<E, 'id' | 't'> : never) : never;
export type Emit = (e: Omit<RawEvent, 'id' | 't'>) => void;

export function safeEmit(emit: Emit, event: EmitInput): void {
  try { emit(event as Omit<RawEvent, 'id' | 't'>); } catch { /* never reaches the page */ }
}

export function guard(isRecording: () => boolean): () => boolean {
  return () => {
    try { return isRecording() === true; } catch { return false; }
  };
}

type Handler = (target: Function, thisArg: unknown, args: unknown[]) => unknown;

/**
 * Replaces obj[key] (found on obj or its prototype chain) with a Proxy of the original function.
 * The Proxy keeps the original's name, length and native-looking toString. The handler decides
 * when to call the original; it is responsible for passing results and errors through unchanged.
 */
export function wrapMethod(obj: object, key: string, handler: Handler): boolean {
  try {
    let owner: object | null = obj;
    let desc: PropertyDescriptor | undefined;
    while (owner && !(desc = Object.getOwnPropertyDescriptor(owner, key))) owner = Object.getPrototypeOf(owner);
    if (!owner || !desc) return false;
    const original = (desc.get ? desc.get.call(obj) : desc.value) as unknown;
    if (typeof original !== 'function') return false;
    const proxy = new Proxy(original, {
      apply(target, thisArg, args) {
        return handler(target, thisArg, args);
      },
    });
    if (desc.get) {
      // Accessor (some environments expose globals this way): assign through its setter.
      if (!desc.set) return false;
      desc.set.call(obj, proxy);
      return (obj as Record<string, unknown>)[key] === proxy;
    }
    Object.defineProperty(owner, key, { ...desc, value: proxy });
    return true;
  } catch {
    return false;
  }
}

// The recorder's own script URL, so its frames can be removed from captured stacks.
const OWN_URL: string | null = (() => {
  try {
    const line = String(new Error().stack).split('\n')[1] || '';
    const m = /\(?((?:chrome-extension|https?|file):\/\/[^\s)]+?):\d+:\d+\)?\s*$/.exec(line);
    return m ? m[1] : null;
  } catch { return null; }
})();

/** The current call stack as a V8 stack string, without the recorder's own frames. */
export function captureStack(): string {
  let limit: number | undefined;
  try {
    const E = Error as ErrorConstructor & { stackTraceLimit?: number };
    limit = E.stackTraceLimit;
    E.stackTraceLimit = 40;
    const raw = String(new Error().stack || '');
    E.stackTraceLimit = limit;
    limit = undefined;
    if (!OWN_URL) return raw;
    return raw.split('\n').filter((line, i) => i === 0 || !line.includes(OWN_URL)).join('\n');
  } catch {
    return '';
  } finally {
    if (limit !== undefined) try { (Error as { stackTraceLimit?: number }).stackTraceLimit = limit; } catch { /* ignore */ }
  }
}

let requestCounter = 0;
const REQUEST_PREFIX = (() => {
  try { return Math.random().toString(36).slice(2, 8); } catch { return 'r'; }
})();
export function nextRequestId(): string {
  return `${REQUEST_PREFIX}-${++requestCounter}`;
}

export const now = (() => {
  try {
    const perf = performance;
    const fn = perf.now.bind(perf);
    return () => fn();
  } catch {
    return () => Date.now();
  }
})();

export function absoluteUrl(raw: unknown): string {
  const text = String(raw);
  try { return new URL(text, location.href).href; } catch { return text; }
}
