// Which action is "current".
// enter(id) makes `id` current for the rest of this task (including its microtasks)
// and clears it in the next macrotask. Each enter schedules its own clearing, so an
// enter in a later task (a request settling) is cleared after that task.
// The recorder never wraps timers, queueMicrotask or MessageChannel to carry the id further.

let currentId: number | null = null;
let generation = 0;

type Later = (fn: () => void) => void;

// A message on our own MessageChannel runs as the next task without timer clamping or
// throttling. Falls back to setTimeout where MessageChannel is unavailable.
const nextTask: Later = (() => {
  try {
    if (typeof MessageChannel === 'function') {
      const queue: (() => void)[] = [];
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        const fn = queue.shift();
        if (fn) fn();
      };
      // Node keeps the process alive for an open port; the browser has no unref.
      (channel.port1 as unknown as { unref?: () => void }).unref?.();
      (channel.port2 as unknown as { unref?: () => void }).unref?.();
      const post = channel.port2.postMessage.bind(channel.port2);
      return (fn) => { queue.push(fn); post(null); };
    }
  } catch { /* fall through */ }
  const st = setTimeout;
  return (fn) => { st(fn, 0); };
})();

export function enter(actionId: number): void {
  currentId = actionId;
  const mine = ++generation;
  nextTask(() => {
    if (generation === mine) currentId = null;
  });
}

export function current(): number | null {
  return currentId;
}
