// Entry of the MAIN-world bundle (recorder.js), run synchronously at document_start.
// Wiring, the recording flag and the emit queue.
//
// Dormant by default: every wrapper passes straight through until the relay posts
// { __af: 'control', recording: true } (a panel connected). If sessionStorage[REC_FLAG] is set at
// start (the page was reloaded with the panel open), it records into a queue at once, and discards
// the queue and clears the flag if no `control` with recording: true arrives within 5000 ms.
import { REC_FLAG, type ControlMessage, type PageMessage, type RawEvent } from '../shared/events';
import { installActions } from './actions';
import { installErrors } from './errors';
import { installNavigation } from './navigation';
import { installNetwork } from './network';
import { installReact } from './react';

(() => {
  try {
    if (window.top !== window) return; // top-level frame only (the manifest already says so)
  } catch {
    return;
  }

  const CONFIRM_MS = 5000;
  const PAGE_WAIT_MS = 3000;
  const setTimer = setTimeout;
  const clearTimer = clearTimeout;
  const microtask: (fn: () => void) => void =
    typeof queueMicrotask === 'function' ? queueMicrotask.bind(window) : (fn) => { Promise.resolve().then(fn); };
  const post = window.postMessage.bind(window);

  let recording = false;
  let confirmed = false;
  let nextId = 0;
  let pageEvent: Extract<RawEvent, { type: 'page' }> | null = null;
  let pageSent = false;
  let out: RawEvent[] = [];
  let flushScheduled = false;
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;
  let pageTimer: ReturnType<typeof setTimeout> | undefined;
  let pageWaitOver = false;

  const isRecording = () => recording;

  function emitRaw(e: Omit<RawEvent, 'id' | 't'>): number | null {
    if (!recording) return null;
    const id = ++nextId;
    const event = { ...e, id, t: Date.now() } as RawEvent;
    if (event.type === 'action') event.actionId = id;
    out.push(event);
    scheduleFlush();
    return id;
  }
  const emit = (e: Omit<RawEvent, 'id' | 't'>) => { emitRaw(e); };

  function send(message: PageMessage): void {
    try { post(message, '*'); } catch { /* uncloneable: dropped */ }
  }

  // The page event is first in the stream. Its React details are known once React has registered
  // (or the document has finished loading), so events wait behind it until then.
  function pageReady(): boolean {
    try {
      return react.info() !== null || document.readyState === 'complete' || pageWaitOver;
    } catch {
      return true;
    }
  }

  function flush(): void {
    flushScheduled = false;
    if (!recording || !confirmed) return;
    if (!pageSent) {
      if (!pageEvent || !pageReady()) return;
      try { pageEvent.react = react.info(); } catch { pageEvent.react = null; }
      pageSent = true;
      out.unshift(pageEvent);
    }
    if (out.length === 0) return;
    const events = out;
    out = [];
    send({ __af: 'events', events });
  }

  function scheduleFlush(): void {
    if (flushScheduled) return;
    flushScheduled = true;
    try { microtask(flush); } catch { flushScheduled = false; }
  }

  function start(isConfirmed: boolean): void {
    recording = true;
    confirmed = isConfirmed;
    out = [];
    pageSent = false;
    pageWaitOver = false;
    let url = '';
    try { url = location.href; } catch { /* ignore */ }
    pageEvent = { type: 'page', id: ++nextId, t: Date.now(), actionId: null, url, react: null };
    try { react.check(); } catch { /* ignore */ }
    try { navigation.reset(); } catch { /* ignore */ }
    if (isConfirmed) confirm();
  }

  function confirm(): void {
    confirmed = true;
    if (confirmTimer !== undefined) { clearTimer(confirmTimer); confirmTimer = undefined; }
    if (pageTimer !== undefined) clearTimer(pageTimer);
    pageTimer = setTimer(() => { pageWaitOver = true; scheduleFlush(); }, PAGE_WAIT_MS);
    scheduleFlush();
  }

  function stop(): void {
    recording = false;
    confirmed = false;
    out = [];
    pageEvent = null;
    pageSent = false;
    if (confirmTimer !== undefined) { clearTimer(confirmTimer); confirmTimer = undefined; }
    if (pageTimer !== undefined) { clearTimer(pageTimer); pageTimer = undefined; }
  }

  // Order matters: React's hook must exist before any page script runs.
  const react = installReact(emit, isRecording);
  const navigation = installNavigation(emit, isRecording);
  installActions(emitRaw as Parameters<typeof installActions>[0], isRecording, react);
  installNetwork(emit, isRecording);
  installErrors(emit, isRecording);
  react.onRenderer(() => { if (recording && confirmed && !pageSent) scheduleFlush(); });

  // Check points for another tool's hook: the first DOM mutation (delivered before the first
  // parser-inserted script runs), DOMContentLoaded, and the start of recording.
  try {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      react.check();
    });
    observer.observe(document, { childList: true, subtree: true });
  } catch { /* ignore */ }
  try {
    document.addEventListener('DOMContentLoaded', () => {
      react.check();
      if (recording) scheduleFlush();
    }, true);
    window.addEventListener('load', () => { if (recording) scheduleFlush(); }, true);
  } catch { /* ignore */ }

  // Control messages from the relay.
  try {
    window.addEventListener('message', (event) => {
      try {
        if (event.source !== window) return;
        const data = event.data as ControlMessage | null;
        if (!data || typeof data !== 'object' || data.__af !== 'control') return;
        event.stopImmediatePropagation(); // our own message: the page's listeners need not see it
        if (data.recording === true) {
          if (!recording) start(true);
          else if (!confirmed) confirm();
          send({ __af: 'ready' });
        } else if (data.recording === false) {
          stop();
        }
      } catch { /* ignore */ }
    }, true);
  } catch { /* ignore */ }

  // Reloaded with the panel open: record from the very start, pending confirmation.
  try {
    if (sessionStorage.getItem(REC_FLAG) === '1') {
      start(false);
      confirmTimer = setTimer(() => {
        confirmTimer = undefined;
        if (confirmed) return;
        stop();
        try { sessionStorage.removeItem(REC_FLAG); } catch { /* ignore */ }
      }, CONFIRM_MS);
    }
  } catch { /* storage unavailable: stay dormant */ }
})();
