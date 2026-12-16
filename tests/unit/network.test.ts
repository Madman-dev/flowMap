// @vitest-environment happy-dom
// fetch is stubbed; the wrappers are installed on top of the stub, as the recorder installs them on the page.
import { test, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { installNetwork } from '../../src/recorder/network';
import { enter } from '../../src/recorder/context';
import { BODY_CAP, type RawEvent } from '../../src/shared/events';

type Emitted = Omit<RawEvent, 'id' | 't'> & Record<string, any>;
type Handler = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const BODY_METHODS = ['json', 'text', 'arrayBuffer', 'blob', 'formData'] as const;
const saved: { fetch: typeof fetch; body: Record<string, unknown>; xhr: Record<string, unknown> } = {
  fetch: window.fetch,
  body: {},
  xhr: {},
};

let emitted: Emitted[];
let recording: boolean;
let stub: ReturnType<typeof vi.fn<Handler>>;

function install(handler: Handler, emit: (e: Emitted) => void = (e) => void emitted.push(e)) {
  stub = vi.fn<Handler>(handler);
  window.fetch = stub as unknown as typeof fetch;
  installNetwork(emit as (e: Omit<RawEvent, 'id' | 't'>) => void, () => recording);
}

const json = (value: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(value), { status: 200, ...init, headers: { 'content-type': 'application/json', ...(init.headers as object) } });

const byType = (type: string) => emitted.filter((e) => e.type === type);

beforeEach(() => {
  emitted = [];
  recording = true;
  saved.fetch = window.fetch;
  for (const m of BODY_METHODS) saved.body[m] = Response.prototype[m];
  for (const m of ['open', 'send', 'setRequestHeader'] as const) saved.xhr[m] = XMLHttpRequest.prototype[m];
});

afterEach(() => {
  window.fetch = saved.fetch;
  for (const m of BODY_METHODS) (Response.prototype as any)[m] = saved.body[m];
  for (const m of ['open', 'send', 'setRequestHeader']) (XMLHttpRequest.prototype as any)[m] = saved.xhr[m];
});

test('dormant: fetch passes through and emits nothing', async () => {
  recording = false;
  const response = json({ ok: true });
  install(async () => response);
  const init = { method: 'POST', body: '{"a":1}' };
  const res = await window.fetch('/api/cart', init);
  expect(res).toBe(response);
  expect(stub).toHaveBeenCalledTimes(1);
  expect(stub.mock.calls[0][0]).toBe('/api/cart');
  expect(stub.mock.calls[0][1]).toBe(init);
  expect(await res.json()).toEqual({ ok: true });
  await new Promise((r) => setTimeout(r, 20));
  expect(emitted).toEqual([]);
});

test('recording: emits request then response sharing one requestId, with method, absolute url, JSON body and status', async () => {
  install(async () => json({ ok: true, count: 3 }));
  enter(7);
  const res = await window.fetch('/api/cart', {
    method: 'post',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productId: 81, qty: 1 }),
  });
  expect(res.status).toBe(200);
  await vi.waitFor(() => expect(byType('response')).toHaveLength(1));
  expect(emitted.map((e) => e.type)).toEqual(['request', 'response']);
  const [request, response] = emitted;
  expect(request).toMatchObject({
    type: 'request',
    api: 'fetch',
    method: 'POST',
    url: 'http://localhost:5173/api/cart',
    actionId: 7,
    headers: { 'content-type': 'application/json' },
    body: { kind: 'json', text: '{"productId":81,"qty":1}' },
  });
  expect(typeof request.requestId).toBe('string');
  expect(typeof request.stack).toBe('string');
  expect(response).toMatchObject({
    type: 'response',
    requestId: request.requestId,
    status: 200,
    actionId: 7,
    failure: null,
    headers: { 'content-type': 'application/json' },
    body: { kind: 'json', text: '{"ok":true,"count":3}' },
  });
  expect(response.durationMs).toBeGreaterThanOrEqual(0);
});

test('the page receives a response whose body is still readable after capture', async () => {
  install(async () => json({ ok: true, count: 3 }));
  const res = await window.fetch('/api/cart', { method: 'POST', body: '{}' });
  await vi.waitFor(() => expect(byType('response')).toHaveLength(1));
  expect(res.bodyUsed).toBe(false);
  expect(await res.json()).toEqual({ ok: true, count: 3 });
  expect(byType('response')[0].body).toMatchObject({ kind: 'json', text: '{"ok":true,"count":3}' });
});

test('fetch(new Request(url, { method: "POST", body })) → request body kind "skipped", and the page request body is not consumed', async () => {
  let seen = '';
  install(async (input) => {
    seen = await (input as Request).text();
    return json({ ok: true });
  });
  const req = new Request('http://localhost:5173/api/cart', { method: 'POST', body: '{"productId":81}' });
  await window.fetch(req);
  expect(seen).toBe('{"productId":81}');
  expect(stub.mock.calls[0][0]).toBe(req);
  const request = byType('request')[0];
  expect(request).toMatchObject({ method: 'POST', url: 'http://localhost:5173/api/cart', body: { kind: 'skipped' } });
});

test('a ReadableStream request body is skipped and passed through untouched', async () => {
  install(async () => json({ ok: true }));
  const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('x')); c.close(); } });
  const init = { method: 'POST', body, duplex: 'half' } as RequestInit;
  await window.fetch('/api/upload', init);
  expect(stub.mock.calls[0][1]).toBe(init);
  expect(byType('request')[0]).toMatchObject({ body: { kind: 'skipped', reason: 'stream' } });
});

test('a rejected fetch rejects with the identical error object and emits response with status 0 and failure = error message', async () => {
  const error = new TypeError('Failed to fetch');
  install(async () => { throw error; });
  enter(3);
  const p = window.fetch('/api/cart');
  await expect(p).rejects.toBe(error);
  await vi.waitFor(() => expect(byType('response')).toHaveLength(1));
  const [request, response] = emitted;
  expect(response).toMatchObject({ requestId: request.requestId, status: 0, failure: 'Failed to fetch', actionId: 3, body: { kind: 'none' } });
});

test('an aborted fetch rejects with the AbortError unchanged', async () => {
  const controller = new AbortController();
  let abortError: unknown;
  install((_input, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => {
      abortError = new DOMException('The operation was aborted.', 'AbortError');
      reject(abortError);
    });
  }));
  const p = window.fetch('/api/slow', { signal: controller.signal });
  controller.abort();
  const caught = await p.then(() => null, (e) => e);
  expect(caught).toBe(abortError);
  expect((caught as DOMException).name).toBe('AbortError');
  await vi.waitFor(() => expect(byType('response')).toHaveLength(1));
  expect(byType('response')[0]).toMatchObject({ status: 0, failure: 'The operation was aborted.' });
});

test('a throwing emit never reaches the caller', async () => {
  install(async () => json({ ok: true }), () => { throw new Error('emit failed'); });
  const res = await window.fetch('/api/cart', { method: 'POST', body: '{"a":1}' });
  expect(await res.json()).toEqual({ ok: true });
  const error = new TypeError('Failed to fetch');
  install(async () => { throw error; }, () => { throw new Error('emit failed'); });
  await expect(window.fetch('/api/cart')).rejects.toBe(error);
});

test('response with content-length above BODY_CAP → skipped, reason "too-large"; image/png → reason "binary"; text/event-stream → reason "stream"', async () => {
  install(async (input) => {
    const url = String(input);
    if (url.endsWith('/big')) {
      return new Response('{"a":1}', { headers: { 'content-type': 'application/json', 'content-length': String(BODY_CAP + 1) } });
    }
    if (url.endsWith('/image')) return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'content-type': 'image/png' } });
    return new Response('data: 1\n\n', { headers: { 'content-type': 'text/event-stream' } });
  });
  const big = await window.fetch('/api/big');
  const image = await window.fetch('/api/image');
  const stream = await window.fetch('/api/stream');
  await vi.waitFor(() => expect(byType('response')).toHaveLength(3));
  const bodies = byType('response').map((r) => r.body);
  expect(bodies[0]).toMatchObject({ kind: 'skipped', reason: 'too-large', size: BODY_CAP + 1 });
  expect(bodies[1]).toMatchObject({ kind: 'skipped', reason: 'binary' });
  expect(bodies[2]).toMatchObject({ kind: 'skipped', reason: 'stream' });
  // the page still gets every byte
  expect(await big.text()).toBe('{"a":1}');
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));
  expect(await stream.text()).toBe('data: 1\n\n');
});

test('a text body with no content-length longer than BODY_CAP → truncated true and text length BODY_CAP', async () => {
  const full = 'a'.repeat(BODY_CAP * 2 + 17);
  install(async () => {
    const bytes = new TextEncoder().encode(full);
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.length; i += 16384) c.enqueue(bytes.slice(i, i + 16384));
        c.close();
      },
    });
    return new Response(body, { headers: { 'content-type': 'text/plain' } });
  });
  const res = await window.fetch('/api/long');
  expect(res.headers.get('content-length')).toBe(null);
  await vi.waitFor(() => expect(byType('response')).toHaveLength(1));
  const body = byType('response')[0].body;
  expect(body.kind).toBe('text');
  expect(body.truncated).toBe(true);
  expect(body.text.length).toBe(BODY_CAP);
  expect(await res.text()).toBe(full);
});

test('body-read promises carry the request\'s action into the code after them', async () => {
  const { current } = await import('../../src/recorder/context');
  install(async () => json({ ok: true }));
  enter(11);
  const res = await window.fetch('/api/cart');
  await new Promise((r) => setTimeout(r, 30)); // the action is cleared by now
  expect(current()).toBe(null);
  await res.json();
  expect(current()).toBe(11);
});

test('an endless text body is given up after 10 s as "stream", while the page keeps receiving every chunk', async () => {
  let timer: ReturnType<typeof setInterval> | undefined;
  install(async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        let n = 0;
        timer = setInterval(() => c.enqueue(new TextEncoder().encode(`line ${++n}\n`)), 250);
      },
      cancel() { /* only the copy is cancelled */ },
    });
    return new Response(body, { headers: { 'content-type': 'text/plain' } });
  });
  const res = await window.fetch('/api/endless');
  const reader = res.body!.getReader();
  let received = '';
  const reading = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += new TextDecoder().decode(value);
    }
  })();
  await vi.waitFor(() => expect(byType('response')).toHaveLength(1), { timeout: 12_000, interval: 200 });
  expect(byType('response')[0].body).toEqual({ kind: 'skipped', reason: 'stream' });
  const before = received.length;
  await new Promise((r) => setTimeout(r, 600));
  expect(received.length).toBeGreaterThan(before); // the page's own copy is still flowing
  expect(received.startsWith('line 1\nline 2\n')).toBe(true);
  clearInterval(timer);
  await reader.cancel();
  await reading;
}, 15_000);

// ---------- recording never changes what the page sends ----------

test('one-shot header iterators reach the native fetch untouched while recording', async () => {
  // Browsers' Headers accept any iterable of pairs (and so consume an iterator); happy-dom's does not.
  const HappyHeaders = window.Headers;
  class BrowserLikeHeaders extends HappyHeaders {
    constructor(init?: any) {
      const iterable = init && typeof init === 'object' && !Array.isArray(init) && !(init instanceof HappyHeaders) && typeof init[Symbol.iterator] === 'function';
      super(iterable ? Array.from(init as Iterable<[string, string]>) : init);
    }
  }
  window.Headers = BrowserLikeHeaders as typeof Headers;
  onTestFinished(() => { window.Headers = HappyHeaders; });
  const received: [string, string][][] = [];
  install(async (_input, init) => {
    // happy-dom's Headers does not take arbitrary iterables; read the pairs as the browser would.
    received.push(Array.from(init!.headers as Iterable<[string, string]>));
    return json({ ok: true });
  });
  recording = false;
  await window.fetch('/api/a', { headers: new Map([['x-token', 'abc']]).entries() as unknown as HeadersInit });
  recording = true;
  await window.fetch('/api/a', { headers: new Map([['x-token', 'abc']]).entries() as unknown as HeadersInit });
  function* pairs() { yield ['x-gen', '1'] as [string, string]; }
  await window.fetch('/api/a', { headers: pairs() as unknown as HeadersInit });
  expect(received).toEqual([[['x-token', 'abc']], [['x-token', 'abc']], [['x-gen', '1']]]);
  // An iterator cannot be read without consuming it: recorded as no headers.
  expect(byType('request')[0].headers).toEqual({});
});

test('headers given as Headers, arrays and plain objects are recorded; values that need conversion are not converted', async () => {
  install(async () => json({ ok: true }));
  let converted = 0;
  const value = { toString() { converted++; return 'v'; } };
  await window.fetch('/api/a', { headers: new Headers({ 'X-A': '1' }) });
  await window.fetch('/api/a', { headers: [['X-B', '2']] });
  await window.fetch('/api/a', { headers: { 'X-C': '3', 'X-D': value as unknown as string } });
  expect(byType('request').map((r) => r.headers)).toEqual([{ 'x-a': '1' }, { 'x-b': '2' }, { 'x-c': '3', 'x-d': '[unreadable]' }]);
  expect(converted).toBe(0); // the stub never converts; the recorder must not either
});

test('an init whose method, headers and body are one-shot getters: the native fetch still gets every value, read once', async () => {
  const reads = { method: 0, headers: 0, body: 0 };
  const oneShot = <T>(key: keyof typeof reads, value: T) => () => (++reads[key] === 1 ? value : undefined);
  const method = oneShot('method', 'POST');
  const headers = oneShot('headers', { 'X-A': '1' });
  const body = oneShot('body', '{"a":1}');
  const init = { get method() { return method(); }, get headers() { return headers(); }, get body() { return body(); } } as RequestInit;
  let seen: unknown;
  install(async (_input, i) => {
    seen = { method: i!.method, headers: i!.headers, body: i!.body };
    return json({ ok: true });
  });
  await window.fetch('/api/a', init);
  expect(stub.mock.calls[0][1]).toBe(init);
  expect(seen).toEqual({ method: 'POST', headers: { 'X-A': '1' }, body: '{"a":1}' });
  expect(reads).toEqual({ method: 1, headers: 1, body: 1 });
  expect(byType('request')[0]).toMatchObject({ method: 'UNKNOWN', headers: {}, body: { kind: 'skipped', reason: 'unreadable' } });
});

test('a Request (or subclass) and a URL-like input are read without running page code', async () => {
  const calls = { url: 0, method: 0, headers: 0, body: 0, toString: 0 };
  class Counting extends Request {
    get url() { calls.url++; return super.url; }
    get method() { calls.method++; return super.method; }
    get headers() { calls.headers++; return super.headers; }
    get body() { calls.body++; return super.body; }
  }
  install(async () => json({ ok: true }));
  const req = new Counting('http://localhost:5173/api/r', { method: 'POST', body: 'x', headers: { 'X-R': '1' } });
  for (const k of Object.keys(calls) as (keyof typeof calls)[]) calls[k] = 0; // the DOM shim's constructor reads some itself
  await window.fetch(req);
  const like = { toString() { calls.toString++; return '/api/like'; } };
  await window.fetch(like as unknown as string);
  expect(calls).toEqual({ url: 0, method: 0, headers: 0, body: 0, toString: 0 });
  expect(stub.mock.calls[0][0]).toBe(req);
  expect(stub.mock.calls[1][0]).toBe(like);
  const [r1, r2] = byType('request');
  expect(r1).toMatchObject({ method: 'POST', url: 'http://localhost:5173/api/r', headers: { 'x-r': '1' }, body: { kind: 'skipped', reason: 'unreadable' } });
  expect(r2.url).toBe('');
});

test('XHR: open, setRequestHeader and send arguments reach the native methods untouched and are never converted by the recorder', async () => {
  const nativeCalls: unknown[][] = [];
  let conversions = 0;
  const tracked = (label: string) => ({ toString() { conversions++; return label; } });
  // Stand-ins for the native methods: they convert their arguments once, as the browser does.
  const proto = XMLHttpRequest.prototype as any;
  proto.open = function (...args: unknown[]) { nativeCalls.push(['open', ...args.map(String)]); };
  proto.setRequestHeader = function (name: unknown, value: unknown) { nativeCalls.push(['setRequestHeader', String(name), String(value)]); };
  proto.send = function (body: unknown) { nativeCalls.push(['send', body]); };
  install(async () => json({ ok: true }));
  const xhr = new XMLHttpRequest();
  const body = tracked('payload');
  xhr.open(tracked('post') as unknown as string, tracked('/api/x') as unknown as string);
  xhr.setRequestHeader('X-Plain', 'yes');
  xhr.setRequestHeader(tracked('X-Name') as unknown as string, tracked('value') as unknown as string);
  xhr.send(body as unknown as string);
  expect(nativeCalls).toEqual([
    ['open', 'post', '/api/x'],
    ['setRequestHeader', 'X-Plain', 'yes'],
    ['setRequestHeader', 'X-Name', 'value'],
    ['send', body],
  ]);
  expect(conversions).toBe(4); // open's two and setRequestHeader's two, each converted once by the "native" method; the body never
  expect(byType('request')[0]).toMatchObject({ api: 'xhr', method: 'UNKNOWN', url: '', headers: { 'x-plain': 'yes' }, body: { kind: 'skipped', reason: 'unreadable' } });
});

test('fetch(request, init): init.headers replace the Request\'s own headers in the record, as they do on the wire', async () => {
  install(async () => json({ ok: true }));
  const withBoth = new Request('http://localhost:5173/api/a', { headers: { 'X-A': '1' } });
  await window.fetch(withBoth, { headers: { 'X-B': '2' } });
  const requestOnly = new Request('http://localhost:5173/api/a', { headers: { 'X-A': '1' } });
  await window.fetch(requestOnly, { method: 'GET' });
  expect(byType('request').map((r) => r.headers)).toEqual([{ 'x-b': '2' }, { 'x-a': '1' }]);
});
