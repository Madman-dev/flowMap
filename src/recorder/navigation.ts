// Address changes inside the page: pushState, replaceState, popstate.
// `from` and `to` are absolute URLs.
import type { RawEvent } from '../shared/events';
import { current } from './context';
import { guard, safeEmit, wrapMethod } from './util';

export function installNavigation(emit: (e: Omit<RawEvent, 'id' | 't'>) => void, isRecording: () => boolean): { reset(): void } {
  const on = guard(isRecording);
  let last = '';
  const href = () => { try { return location.href; } catch { return ''; } };

  try {
    if (typeof History === 'function') {
      for (const via of ['pushState', 'replaceState'] as const) {
        wrapMethod(History.prototype, via, (original, thisArg, args) => {
          if (!on()) return Reflect.apply(original, thisArg, args);
          const from = href();
          const result = Reflect.apply(original, thisArg, args);
          try {
            const to = href();
            last = to;
            safeEmit(emit, { type: 'navigation', actionId: current(), from, to, via });
          } catch { /* ignore */ }
          return result;
        });
      }
    }
  } catch { /* ignore */ }

  try {
    window.addEventListener('popstate', () => {
      if (!on()) return;
      try {
        const to = href();
        const from = last || to;
        last = to;
        safeEmit(emit, { type: 'navigation', actionId: current(), from, to, via: 'popstate' });
      } catch { /* ignore */ }
    }, true);
    // Hash links change the address without an event we report; keep `last` right for the next popstate.
    window.addEventListener('hashchange', () => { if (on()) last = href(); }, true);
  } catch { /* ignore */ }

  return { reset: () => { last = href(); } };
}
