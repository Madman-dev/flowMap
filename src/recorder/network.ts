// fetch and XMLHttpRequest wrappers, body capture.
// While not recording every wrapper calls straight through and reads nothing.
// While recording, the page still receives exactly the same values and errors; response
// bodies are read only from a clone, and only when they are small text.
import { BODY_CAP, type Body, type RawEvent } from '../shared/events';
import { enter, current } from './context';
import { absoluteUrl, captureStack, guard, nextRequestId, now, safeEmit, wrapMethod, type EmitInput } from './util';

interface Pending { requestId: string; actionId: number | null; start: number }

const BODY_METHODS = ['json', 'text', 'arrayBuffer', 'blob', 'formData', 'bytes'];
// A text body still arriving after this long behaves like a stream: stop reading the copy.
const BODY_WAIT_MS = 10000;
const setTimer = setTimeout;
const clearTimer = clearTimeout;

export function installNetwork(emit: (e: Omit<RawEvent, 'id' | 't'>) => void, isRecording: () => boolean): void {
  const on = guard(isRecording);
  const send = (e: EmitInput) => safeEmit(emit, e);
  // Response object → actionId of the request that produced it (for body-read promises).
  const responseAction = new WeakMap<object, number>();

  // ---------- fetch ----------
  try {
    if (typeof window.fetch === 'function') {
      wrapMethod(window, 'fetch', (original, thisArg, args) => {
        if (!on()) return Reflect.apply(original, thisArg, args);
        let pending: Pending | null = null;
        try { pending = startFetch(args); } catch { pending = null; }
        let result: Promise<Response>;
        try {
          result = Reflect.apply(original, thisArg, args) as Promise<Response>;
        } catch (error) {
          if (pending) try { onFailure(pending, error); } catch { /* ignore */ }
          throw error;
        }
        if (!pending) return result;
        const p = pending;
        try {
          return result.then(
            (response) => {
              try { onFetchResponse(p, response); } catch { /* ignore */ }
              return response;
            },
            (error) => {
              try { onFailure(p, error); } catch { /* ignore */ }
              throw error;
            },
          );
        } catch {
          return result;
        }
      });
    }
  } catch { /* fetch stays untouched */ }

  // Reads the page's arguments without running page code and without consuming anything: the
  // native fetch must receive exactly what the page passed (one-shot iterators, getters included).
  function startFetch(args: unknown[]): Pending {
    const [input, init] = args;
    const isRequest = isInstance(input, 'Request');
    let url = '';
    if (typeof input === 'string') url = absoluteUrl(input);
    else if (isRequest) url = absoluteUrl(String(native.requestUrl(input) ?? ''));
    else if (isInstance(input, 'URL')) url = String(native.urlHref(input) ?? '');
    let method = 'GET';
    if (isRequest) method = String(native.requestMethod(input) ?? 'GET').toUpperCase();
    const headers: Record<string, string> = {};
    if (isRequest) readHeaders(native.requestHeaders(input), headers);
    const initObject = init !== null && typeof init === 'object' ? (init as object) : null;
    let body: Body = { kind: 'none' };
    const requestBody = isRequest ? native.requestBody(input) : null;
    if (requestBody !== null && requestBody !== undefined) body = { kind: 'skipped', reason: 'unreadable' };
    if (initObject) {
      const m = readData(initObject, 'method');
      if (!m.ok) method = 'UNKNOWN';
      else if (typeof m.value === 'string') method = m.value.toUpperCase();
      else if (m.value !== undefined && m.value !== null) method = 'UNKNOWN';
      const h = readData(initObject, 'headers');
      if (!h.ok || (h.value !== undefined && h.value !== null)) {
        // init.headers replace the Request's own headers on the wire, so the record drops those too.
        for (const key of Object.keys(headers)) delete headers[key];
        const own: Record<string, string> = {};
        if (h.ok && readHeaders(h.value, own)) Object.assign(headers, own);
      }
      const b = readData(initObject, 'body');
      if (!b.ok) body = { kind: 'skipped', reason: 'unreadable' };
      else if (b.value !== undefined && b.value !== null) {
        try { body = describeRequestBody(b.value, headers['content-type']); } catch { body = { kind: 'skipped', reason: 'unreadable' }; }
      }
    }
    const pending: Pending = { requestId: nextRequestId(), actionId: current(), start: now() };
    send({ type: 'request', actionId: pending.actionId, requestId: pending.requestId, api: 'fetch', method, url, headers, body, stack: captureStack() });
    return pending;
  }

  function onFetchResponse(p: Pending, response: Response): void {
    if (p.actionId !== null) {
      enter(p.actionId);
      try { responseAction.set(response, p.actionId); } catch { /* ignore */ }
    }
    const durationMs = Math.round(now() - p.start);
    const headers: Record<string, string> = {};
    try { response.headers.forEach((v, k) => { headers[String(k).toLowerCase()] = v; }); } catch { /* ignore */ }
    const base = { type: 'response' as const, actionId: p.actionId, requestId: p.requestId, status: response.status, statusText: response.statusText, durationMs, headers, failure: null };
    const plan = planResponseBody(headers['content-type'], headers['content-length']);
    if ('skip' in plan) {
      send({ ...base, body: plan.skip });
      return;
    }
    if (response.body === null || response.bodyUsed) {
      send({ ...base, body: response.body === null ? { kind: 'none' } : { kind: 'skipped', reason: 'unreadable' } });
      return;
    }
    let clone: Response;
    try { clone = response.clone(); } catch {
      send({ ...base, body: { kind: 'skipped', reason: 'unreadable' } });
      return;
    }
    readCapped(clone).then(
      (r) => send({ ...base, body: r === 'slow' ? { kind: 'skipped', reason: 'stream' } : { kind: plan.kind, text: r.text, size: r.size, ...(r.truncated ? { truncated: true } : {}) } }),
      () => send({ ...base, body: { kind: 'skipped', reason: 'unreadable' } }),
    );
  }

  function onFailure(p: Pending, error: unknown): void {
    if (p.actionId !== null) enter(p.actionId);
    send({
      type: 'response', actionId: p.actionId, requestId: p.requestId, status: 0, statusText: '',
      durationMs: Math.round(now() - p.start), headers: {}, body: { kind: 'none' }, failure: errorMessage(error),
    });
  }

  // ---------- Response body reads: carry the request's action past `await res.json()` ----------
  try {
    if (typeof Response === 'function') {
      for (const method of BODY_METHODS) {
        if (typeof (Response.prototype as unknown as Record<string, unknown>)[method] !== 'function') continue;
        wrapMethod(Response.prototype, method, (original, thisArg, args) => {
          const result = Reflect.apply(original, thisArg, args) as Promise<unknown>;
          if (!on()) return result;
          let actionId: number | undefined;
          try { actionId = responseAction.get(thisArg as object); } catch { actionId = undefined; }
          if (actionId === undefined) return result;
          const id = actionId;
          try {
            return result.then(
              (value) => { enter(id); return value; },
              (error) => { enter(id); throw error; },
            );
          } catch {
            return result;
          }
        });
      }
    }
  } catch { /* body reads stay untouched */ }

  // ---------- XMLHttpRequest ----------
  interface XhrInfo { method: string; url: string; headers: Record<string, string>; pending?: Pending; outcome?: string }
  const xhrInfo = new WeakMap<object, XhrInfo>();
  const listening = new WeakSet<object>();

  try {
    if (typeof XMLHttpRequest === 'function') {
      const proto = XMLHttpRequest.prototype;
      wrapMethod(proto, 'open', (original, thisArg, args) => {
        const result = Reflect.apply(original, thisArg, args);
        try {
          if (on()) {
            // Only primitives and URL objects are read: anything else would run page code (toString).
            const [m, u] = args;
            const method = typeof m === 'string' ? m.toUpperCase() : 'UNKNOWN';
            const url = typeof u === 'string' ? absoluteUrl(u) : isInstance(u, 'URL') ? String(native.urlHref(u) ?? '') : '';
            xhrInfo.set(thisArg as object, { method, url, headers: {} });
          }
          else xhrInfo.delete(thisArg as object);
        } catch { /* ignore */ }
        return result;
      });
      wrapMethod(proto, 'setRequestHeader', (original, thisArg, args) => {
        const result = Reflect.apply(original, thisArg, args);
        if (!on()) return result;
        try {
          const info = xhrInfo.get(thisArg as object);
          if (info) {
            const name = typeof args[0] === 'string' ? args[0].toLowerCase() : null;
            const value = headerValue(args[1]);
            if (name !== null) info.headers[name] = name in info.headers ? `${info.headers[name]}, ${value}` : value;
          }
        } catch { /* ignore */ }
        return result;
      });
      wrapMethod(proto, 'send', (original, thisArg, args) => {
        if (!on()) return Reflect.apply(original, thisArg, args);
        const xhr = thisArg as XMLHttpRequest;
        let info: XhrInfo | undefined;
        try {
          info = xhrInfo.get(xhr);
          if (info) startXhr(xhr, info, args[0]);
        } catch { info = undefined; }
        try {
          return Reflect.apply(original, thisArg, args);
        } catch (error) {
          try { if (info && info.pending) { onFailure(info.pending, error); info.pending = undefined; } } catch { /* ignore */ }
          throw error;
        }
      });
    }
  } catch { /* XHR stays untouched */ }

  function startXhr(xhr: XMLHttpRequest, info: XhrInfo, rawBody: unknown): void {
    let body: Body = { kind: 'none' };
    try {
      if (rawBody !== undefined && rawBody !== null && info.method !== 'GET' && info.method !== 'HEAD') {
        body = describeRequestBody(rawBody, info.headers['content-type']);
      }
    } catch { body = { kind: 'skipped', reason: 'unreadable' }; }
    const pending: Pending = { requestId: nextRequestId(), actionId: current(), start: now() };
    info.pending = pending;
    info.outcome = undefined;
    send({ type: 'request', actionId: pending.actionId, requestId: pending.requestId, api: 'xhr', method: info.method, url: info.url, headers: { ...info.headers }, body, stack: captureStack() });
    if (!listening.has(xhr)) {
      listening.add(xhr);
      // Capture listeners on the target run before the page's own listeners and on* handlers.
      const enterAction = () => {
        try { const p = xhrInfo.get(xhr)?.pending; if (p && p.actionId !== null) enter(p.actionId); } catch { /* ignore */ }
      };
      const mark = (outcome: string) => () => {
        enterAction();
        try { const i = xhrInfo.get(xhr); if (i) i.outcome = outcome; } catch { /* ignore */ }
      };
      xhr.addEventListener('readystatechange', enterAction, true);
      xhr.addEventListener('load', enterAction, true);
      xhr.addEventListener('error', mark('Network error'), true);
      xhr.addEventListener('abort', mark('Aborted'), true);
      xhr.addEventListener('timeout', mark('Timed out'), true);
      xhr.addEventListener('loadend', () => {
        try { finishXhr(xhr); } catch { /* ignore */ }
      }, true);
    }
  }

  function finishXhr(xhr: XMLHttpRequest): void {
    const info = xhrInfo.get(xhr);
    const p = info && info.pending;
    if (!info || !p) return;
    info.pending = undefined;
    if (p.actionId !== null) enter(p.actionId);
    const durationMs = Math.round(now() - p.start);
    if (info.outcome) {
      send({ type: 'response', actionId: p.actionId, requestId: p.requestId, status: 0, statusText: '', durationMs, headers: {}, body: { kind: 'none' }, failure: info.outcome });
      return;
    }
    const headers = parseHeaderBlock(xhr.getAllResponseHeaders());
    let body: Body;
    const plan = planResponseBody(headers['content-type'], headers['content-length']);
    if ('skip' in plan) body = plan.skip;
    else {
      const type = xhr.responseType;
      try {
        let text: string | null = null;
        if (type === '' || type === 'text') text = xhr.responseText;
        else if (type === 'json') text = xhr.response === null ? null : JSON.stringify(xhr.response);
        if (text === null) body = type === 'document' ? { kind: 'skipped', reason: 'unreadable' } : type === 'json' ? { kind: 'none' } : { kind: 'skipped', reason: 'binary' };
        else if (text === '') body = { kind: 'none' };
        else body = { kind: plan.kind, ...capText(text) };
      } catch {
        body = { kind: 'skipped', reason: 'unreadable' };
      }
    }
    send({ type: 'response', actionId: p.actionId, requestId: p.requestId, status: xhr.status, statusText: xhr.statusText, durationMs, headers, body, failure: null });
  }
}

// ---------- body helpers (pure) ----------

function errorMessage(error: unknown): string {
  try {
    if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message);
    return String(error);
  } catch {
    return 'Request failed';
  }
}

// ---------- reading page values safely ----------

type Ctor = { prototype: object };
function ctor(name: string): Ctor | null {
  try {
    const c = (globalThis as unknown as Record<string, unknown>)[name];
    return typeof c === 'function' ? (c as unknown as Ctor) : null;
  } catch { return null; }
}
// Constructors and native accessors captured when the recorder starts, before any page script runs.
const CTORS: Record<string, Ctor | null> = {};
for (const name of ['Request', 'URL', 'Headers', 'FormData', 'URLSearchParams', 'Blob', 'ReadableStream']) CTORS[name] = ctor(name);

function isInstance(value: unknown, name: string): boolean {
  const c = CTORS[name];
  if (!c || value === null || typeof value !== 'object') return false;
  try { return Object.prototype.isPrototypeOf.call(c.prototype, value); } catch { return false; }
}

// The descriptor on the interface's prototype (or a parent prototype, as some DOM shims define them).
function protoDescriptor(name: string, key: string): PropertyDescriptor | undefined {
  const c = CTORS[name];
  for (let o: object | null = c ? c.prototype : null, depth = 0; o && o !== Object.prototype && depth < 10; o = Object.getPrototypeOf(o), depth++) {
    const d = Object.getOwnPropertyDescriptor(o, key);
    if (d) return d;
  }
  return undefined;
}

function nativeGetter(name: string, key: string): (obj: unknown) => unknown {
  let get: ((this: unknown) => unknown) | undefined;
  try {
    const d = protoDescriptor(name, key);
    get = d && typeof d.get === 'function' ? d.get : undefined;
  } catch { get = undefined; }
  return (obj) => {
    if (!get) return undefined;
    try { return get.call(obj); } catch { return undefined; }
  };
}
function nativeMethod(name: string, key: string): ((obj: unknown, ...args: unknown[]) => unknown) | null {
  try {
    const d = protoDescriptor(name, key);
    const fn = d && typeof d.value === 'function' ? (d.value as Function) : null;
    return fn ? (obj, ...args) => Reflect.apply(fn, obj, args) : null;
  } catch { return null; }
}

const native = {
  requestUrl: nativeGetter('Request', 'url'),
  requestMethod: nativeGetter('Request', 'method'),
  requestHeaders: nativeGetter('Request', 'headers'),
  requestBody: nativeGetter('Request', 'body'),
  urlHref: nativeGetter('URL', 'href'),
  blobSize: nativeGetter('Blob', 'size'),
  headersForEach: nativeMethod('Headers', 'forEach'),
  formDataForEach: nativeMethod('FormData', 'forEach'),
  searchParamsToString: nativeMethod('URLSearchParams', 'toString'),
};

/** A property's value if it is a plain data property (own or inherited); never calls a getter. */
function readData(obj: object, key: string): { ok: true; value: unknown } | { ok: false } {
  try {
    for (let o: object | null = obj, depth = 0; o && depth < 20; o = Object.getPrototypeOf(o), depth++) {
      const d = Object.getOwnPropertyDescriptor(o, key);
      if (!d) continue;
      return 'value' in d ? { ok: true, value: d.value } : { ok: false };
    }
    return { ok: true, value: undefined };
  } catch {
    return { ok: false };
  }
}

const UNREADABLE = '[unreadable]';
function headerValue(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : UNREADABLE;
}

/**
 * Copies headers into `out` when `value` is a Headers object, an array of pairs or a plain object.
 * Anything else (an iterator, a Map, a generator) could be consumed by reading it: returns false.
 */
function readHeaders(value: unknown, out: Record<string, string>): boolean {
  try {
    if (value === null || typeof value !== 'object') return false;
    if (isInstance(value, 'Headers')) {
      if (!native.headersForEach) return false;
      native.headersForEach(value, (v: unknown, k: unknown) => { out[String(k).toLowerCase()] = String(v); });
      return true;
    }
    if (Array.isArray(value)) {
      const length = readData(value, 'length');
      if (!length.ok || typeof length.value !== 'number') return false;
      for (let i = 0; i < Math.min(length.value, 200); i++) {
        const pair = readData(value, String(i));
        if (!pair.ok || !Array.isArray(pair.value)) continue;
        const name = readData(pair.value, '0');
        const v = readData(pair.value, '1');
        if (!name.ok || typeof name.value !== 'string') continue;
        out[name.value.toLowerCase()] = v.ok ? headerValue(v.value) : UNREADABLE;
      }
      return true;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return false;
    for (const key of Object.keys(value)) {
      const v = readData(value, key);
      out[key.toLowerCase()] = v.ok ? headerValue(v.value) : UNREADABLE;
    }
    return true;
  } catch {
    return false;
  }
}

function capText(text: string): { text: string; size: number; truncated?: true } {
  if (text.length > BODY_CAP) return { text: text.slice(0, BODY_CAP), size: text.length, truncated: true };
  return { text, size: text.length };
}

/** Describes a request body without consuming it or running page code. */
export function describeRequestBody(body: unknown, contentType: string | undefined): Body {
  if (typeof body === 'string') {
    const capped = capText(body);
    const trimmed = body.trimStart();
    if (!capped.truncated && (trimmed.startsWith('{') || trimmed.startsWith('['))) {
      try { JSON.parse(body); return { kind: 'json', ...capped }; } catch { /* not JSON */ }
    }
    if (contentType && /x-www-form-urlencoded/i.test(contentType)) return { kind: 'form', ...capped };
    if (capped.truncated && contentType && /json/i.test(contentType)) return { kind: 'json', ...capped };
    return { kind: 'text', ...capped };
  }
  if (body === null || typeof body !== 'object') return { kind: 'skipped', reason: 'unreadable' };
  if (isInstance(body, 'URLSearchParams') && native.searchParamsToString) {
    return { kind: 'form', ...capText(String(native.searchParamsToString(body))) };
  }
  if (isInstance(body, 'FormData') && native.formDataForEach) {
    const entries: [string, string | [string, number]][] = [];
    native.formDataForEach(body, (value: unknown, key: unknown) => {
      if (typeof value === 'string') entries.push([String(key), value]);
      else entries.push([String(key), [String((value as File).name), Number(native.blobSize(value))]]);
    });
    return { kind: 'form', ...capText(JSON.stringify(entries)) };
  }
  if (isInstance(body, 'Blob')) return { kind: 'skipped', reason: 'binary', size: Number(native.blobSize(body)) };
  try {
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return { kind: 'skipped', reason: 'binary', size: (body as ArrayBuffer).byteLength };
  } catch { /* ignore */ }
  if (isInstance(body, 'ReadableStream')) return { kind: 'skipped', reason: 'stream' };
  return { kind: 'skipped', reason: 'unreadable' };
}

type BodyPlan = { kind: 'json' | 'text' | 'form' } | { skip: Body };

export function planResponseBody(contentType: string | undefined, contentLength: string | undefined): BodyPlan {
  const type = (contentType || '').toLowerCase().split(';')[0].trim();
  const length = contentLength !== undefined && /^\d+$/.test(contentLength.trim()) ? Number(contentLength) : null;
  const size = length === null ? {} : { size: length };
  if (type === 'text/event-stream') return { skip: { kind: 'skipped', reason: 'stream', ...size } };
  let kind: 'json' | 'text' | 'form' | null = null;
  if (type === 'application/json' || type.endsWith('+json') || type === 'text/json') kind = 'json';
  else if (type === 'application/x-www-form-urlencoded') kind = 'form';
  else if (type.startsWith('text/')) kind = 'text';
  if (kind === null) return { skip: { kind: 'skipped', reason: 'binary', ...size } };
  if (length !== null && length > BODY_CAP) return { skip: { kind: 'skipped', reason: 'too-large', size: length } };
  return { kind };
}

async function readCapped(response: Response): Promise<{ text: string; size: number; truncated: boolean } | 'slow'> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  let truncated = false;
  let slow = false;
  const timer = setTimer(() => { slow = true; reader.cancel().catch(() => {}); }, BODY_WAIT_MS);
  for (;;) {
    let step: ReadableStreamReadResult<Uint8Array>;
    try { step = await reader.read(); } catch (error) { clearTimer(timer); if (slow) return 'slow'; throw error; }
    const { done, value } = step;
    if (slow) return 'slow';
    if (done) break;
    const chunk = value as Uint8Array;
    const room = BODY_CAP - bytes;
    if (chunk.byteLength > room) {
      text += decoder.decode(chunk.subarray(0, room), { stream: true });
      bytes += chunk.byteLength;
      truncated = true;
      reader.cancel().catch(() => {});
      break;
    }
    text += decoder.decode(chunk, { stream: true });
    bytes += chunk.byteLength;
  }
  clearTimer(timer);
  if (!truncated) text += decoder.decode();
  if (text.length > BODY_CAP) text = text.slice(0, BODY_CAP);
  return { text, size: bytes, truncated };
}

function parseHeaderBlock(block: string): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    for (const line of block.trim().split(/[\r\n]+/)) {
      const i = line.indexOf(':');
      if (i <= 0) continue;
      headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    }
  } catch { /* ignore */ }
  return headers;
}
