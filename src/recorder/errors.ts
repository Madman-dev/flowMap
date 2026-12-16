// Uncaught errors, unhandled rejections and console.error.
import type { RawEvent } from '../shared/events';
import { preview } from '../shared/preview';
import { current } from './context';
import { captureStack, guard, safeEmit, wrapMethod } from './util';

const MAX_MESSAGE = 500;

function messageOf(value: unknown): string {
  try {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object' && typeof (value as { message?: unknown }).message === 'string'
      && Object.prototype.toString.call(value) === '[object Error]') {
      return (value as Error).message;
    }
    return preview(value).summary;
  } catch {
    return '[unreadable]';
  }
}

function stackOf(value: unknown): string | null {
  try {
    if (value && typeof value === 'object') {
      const desc = Object.getOwnPropertyDescriptor(value, 'stack');
      const stack = desc && 'value' in desc ? desc.value : (value as { stack?: unknown }).stack;
      if (typeof stack === 'string') return stack;
    }
  } catch { /* ignore */ }
  return null;
}

const short = (text: string) => (text.length > MAX_MESSAGE ? text.slice(0, MAX_MESSAGE) + '…' : text);

export function installErrors(emit: (e: Omit<RawEvent, 'id' | 't'>) => void, isRecording: () => boolean): void {
  const on = guard(isRecording);

  try {
    window.addEventListener('error', (event) => {
      if (!on()) return;
      try {
        if (typeof ErrorEvent === 'function' && !(event instanceof ErrorEvent)) return; // resource load errors
        const e = event as ErrorEvent;
        const error = e.error as unknown;
        const message = error !== undefined && error !== null ? messageOf(error) : String(e.message || 'Script error');
        const stack = stackOf(error) ?? (e.filename ? `Error: ${message}\n    at ${e.filename}:${e.lineno}:${e.colno}` : null);
        safeEmit(emit, { type: 'error', actionId: current(), kind: 'uncaught', message: short(message), stack });
      } catch { /* ignore */ }
    }, true);
  } catch { /* ignore */ }

  try {
    window.addEventListener('unhandledrejection', (event) => {
      if (!on()) return;
      try {
        const reason = (event as PromiseRejectionEvent).reason as unknown;
        safeEmit(emit, { type: 'error', actionId: current(), kind: 'rejection', message: short(messageOf(reason)), stack: stackOf(reason) });
      } catch { /* ignore */ }
    }, true);
  } catch { /* ignore */ }

  try {
    wrapMethod(console, 'error', (original, thisArg, args) => {
      if (on()) {
        try {
          const message = args.map((a) => messageOf(a)).join(' ');
          safeEmit(emit, { type: 'error', actionId: current(), kind: 'console', message: short(message), stack: captureStack() });
        } catch { /* ignore */ }
      }
      return Reflect.apply(original, thisArg, args);
    });
  } catch { /* ignore */ }
}
