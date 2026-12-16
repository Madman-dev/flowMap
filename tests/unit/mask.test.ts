// Sensitive-value masking: keys that look like secrets, and headers that always carry them.
import { test, expect } from 'vitest';
import { isSensitiveKey, maskData, maskHeaders } from '../../src/panel/mask';
import { maskUrl, queryData } from '../../src/panel/mask';

test.each(['password', 'Passwd', 'accessToken', 'api_key', 'API-KEY', 'client_secret', 'sessionId'])('%s is sensitive', (k) => expect(isSensitiveKey(k)).toBe(true));
test.each(['email', 'name', 'productId', 'qty', 'passenger'])('%s is not sensitive', (k) => expect(isSensitiveKey(k)).toBe(false));

test('maskData({email:"a@b.co", password:"hunter2", nested:{token:"t"}}) keeps email and wraps both secrets as {__masked:true, value}', () => {
  const input = { email: 'a@b.co', password: 'hunter2', nested: { token: 't' } };
  expect(maskData(input)).toEqual({
    email: 'a@b.co',
    password: { __masked: true, value: 'hunter2' },
    nested: { token: { __masked: true, value: 't' } },
  });
  // The input is not changed.
  expect(input).toEqual({ email: 'a@b.co', password: 'hunter2', nested: { token: 't' } });
});

test('maskData reaches into arrays, masks non-string secrets as text, and leaves plain values alone', () => {
  expect(maskData([{ user: { name: 'Ada', apiKey: 42 } }, 'x'])).toEqual([{ user: { name: 'Ada', apiKey: { __masked: true, value: '42' } } }, 'x']);
  expect(maskData({ credentials: { user: 'a', pin: 1 } })).toEqual({ credentials: { __masked: true, value: '{"user":"a","pin":1}' } });
  expect(maskData('plain')).toBe('plain');
  expect(maskData(null)).toBe(null);
  expect(maskData(7)).toBe(7);
});

test('maskData survives circular input', () => {
  const a: Record<string, unknown> = { token: 'x' };
  a.self = a;
  expect(() => maskData(a)).not.toThrow();
  expect((maskData(a) as Record<string, unknown>).token).toEqual({ __masked: true, value: 'x' });
});

test('maskHeaders masks authorization and cookie regardless of letter case and keeps content-type', () => {
  expect(
    maskHeaders({ Authorization: 'Bearer abc123', COOKIE: 'sid=1', 'content-type': 'application/json', 'Set-Cookie': 'a=b', 'proxy-authorization': 'Basic x', 'X-Api-Key': 'k' }),
  ).toEqual({
    Authorization: { __masked: true, value: 'Bearer abc123' },
    COOKIE: { __masked: true, value: 'sid=1' },
    'content-type': 'application/json',
    'Set-Cookie': { __masked: true, value: 'a=b' },
    'proxy-authorization': { __masked: true, value: 'Basic x' },
    'X-Api-Key': { __masked: true, value: 'k' },
  });
});

test('maskHeaders also masks headers whose names look like secrets', () => {
  expect(maskHeaders({ 'x-auth-token': 't', accept: '*/*' })).toEqual({ 'x-auth-token': { __masked: true, value: 't' }, accept: '*/*' });
});

// Request bodies reach the panel as text: masking must see object keys, so bodies are converted first.
import { maskBody } from '../../src/panel/mask';

test('a URL-encoded form body: password is masked, the other fields stay', () => {
  expect(maskBody({ kind: 'form', text: 'email=a%40b.co&password=hunter2&qty=1' })).toEqual({
    email: 'a@b.co',
    password: { __masked: true, value: 'hunter2' },
    qty: '1',
  });
});

test('a FormData body (JSON array of [key, value] pairs): token is masked, the other fields stay, repeated keys become a list', () => {
  const text = JSON.stringify([['name', 'Ada'], ['token', 't0k3n'], ['tag', 'a'], ['tag', 'b']]);
  expect(maskBody({ kind: 'form', text })).toEqual({
    name: 'Ada',
    token: { __masked: true, value: 't0k3n' },
    tag: ['a', 'b'],
  });
});

test('a JSON body is parsed, then masked at any depth', () => {
  expect(maskBody({ kind: 'json', text: '{"email":"a@b.co","password":"hunter2","user":{"apiKey":"k"}}' })).toEqual({
    email: 'a@b.co',
    password: { __masked: true, value: 'hunter2' },
    user: { apiKey: { __masked: true, value: 'k' } },
  });
});

test('a cut-off JSON body and a plain text body stay text; a body with no text gives undefined', () => {
  expect(maskBody({ kind: 'json', text: '{"a":' })).toBe('{"a":');
  expect(maskBody({ kind: 'text', text: 'hello' })).toBe('hello');
  expect(maskBody({ kind: 'skipped' })).toBeUndefined();
  expect(maskBody({ kind: 'none' })).toBeUndefined();
});

test('maskUrl hides the value of a secret-looking query parameter and leaves the rest of the address alone', () => {
  expect(maskUrl('http://localhost:5173/api/items?token=abc123&page=2#top')).toBe('http://localhost:5173/api/items?token=••••••&page=2#top');
  expect(maskUrl('/api/items?page=2')).toBe('/api/items?page=2');
  expect(maskUrl('http://localhost:5173/api/items')).toBe('http://localhost:5173/api/items');
  expect(maskUrl('/cb?api_key=K&x=1&access%5Ftoken=T&flag')).toBe('/cb?api_key=••••••&x=1&access%5Ftoken=••••••&flag');
  expect(maskUrl('')).toBe('');
});

test('queryData lists the values in an address with secrets wrapped for reveal, and is null when there are none', () => {
  expect(queryData('http://localhost:5173/api/items?token=abc123&page=2')).toEqual({ token: { __masked: true, value: 'abc123' }, page: '2' });
  expect(queryData('http://localhost:5173/api/items')).toBeNull();
  expect(queryData('not a url')).toBeNull();
});
