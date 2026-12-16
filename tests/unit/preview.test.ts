// @vitest-environment happy-dom
import { test, expect } from 'vitest';
import { preview } from '../../src/shared/preview';

test.each([
  [[1, 2, 3], '3 items'], [[{ id: 1 }], '1 item'], ['Added', '"Added"'], [42, '42'], [true, 'true'], [null, 'null'], [undefined, 'undefined'],
  [{ id: 1, name: 'x' }, '{ id, name }'], [() => {}, 'function'], [10n, '10n'], [new Map([[1, 2]]), 'Map(1)'], [new Set([1]), 'Set(1)'],
])('summary of %o is %s', (value, summary) => expect(preview(value).summary).toBe(summary));

test('circular values do not throw and data is JSON-safe', () => {
  const a: any = { n: 1 };
  a.self = a;
  expect(() => JSON.stringify(preview(a).data)).not.toThrow();
  expect(JSON.parse(JSON.stringify(preview(a).data))).toEqual(preview(a).data);
});

test('a getter that throws is replaced, not propagated', () => {
  const o = { get bad() { throw new Error('x'); } };
  expect(() => preview(o)).not.toThrow();
  expect(() => JSON.stringify(preview(o).data)).not.toThrow();
  expect((preview(o).data as Record<string, unknown>).bad).not.toBeUndefined();
});

test('limits: depth 4, 50 keys per object, 100 array items, 500 characters per string', () => {
  // depth: four levels of objects are kept, the fifth is replaced by '…'
  const deep = { a: { b: { c: { d: { e: 1 } } } } };
  const d = preview(deep).data as any;
  expect(typeof d.a.b.c).toBe('object');
  expect(d.a.b.c.d).toBe('…');

  // keys: 50 kept, then one '…' key marks the cut
  const wide: Record<string, number> = {};
  for (let i = 0; i < 80; i++) wide[`k${i}`] = i;
  const w = preview(wide).data as Record<string, unknown>;
  const keys = Object.keys(w);
  expect(keys.length).toBe(51);
  expect(keys.slice(0, 50)).toEqual(Object.keys(wide).slice(0, 50));
  expect(keys[50]).toBe('…');

  // array items: 100 kept, then a '…' item marks the cut
  const long = Array.from({ length: 250 }, (_, i) => i);
  const l = preview(long).data as unknown[];
  expect(l.length).toBe(101);
  expect(l.slice(0, 100)).toEqual(long.slice(0, 100));
  expect(String(l[100]).startsWith('…')).toBe(true);
  expect(preview(long).summary).toBe('250 items');

  // strings: 500 characters kept, then '…'
  const s = preview('x'.repeat(2000)).data as string;
  expect(s.length).toBe(501);
  expect(s.endsWith('…')).toBe(true);
  expect(s.slice(0, 500)).toBe('x'.repeat(500));
  expect(preview({ s: 'y'.repeat(600) }).data).toEqual({ s: 'y'.repeat(500) + '…' });

  // values at the limits are untouched
  expect(preview('z'.repeat(500)).data).toBe('z'.repeat(500));
  expect((preview(Array.from({ length: 100 }, () => 0)).data as unknown[]).length).toBe(100);
});

test('enormous values stay bounded and fast', () => {
  const huge = Array.from({ length: 5000 }, (_, i) => ({ id: i, tags: Array.from({ length: 200 }, (_, j) => `t${j}`), nested: { a: { b: { c: { d: i } } } } }));
  const started = Date.now();
  const p = preview(huge);
  expect(Date.now() - started).toBeLessThan(1000);
  expect(JSON.stringify(p.data).length).toBeLessThan(200_000);
});

test('exotic values: Map, Set, BigInt, functions, symbols, dates, errors', () => {
  const p = preview({ m: new Map([['a', 1]]), s: new Set([1, 2]), b: 5n, f: function named() {}, y: Symbol('q'), d: new Date(0), e: new Error('nope'), u: undefined, n: NaN });
  expect(() => JSON.stringify(p.data)).not.toThrow();
  const d = p.data as Record<string, any>;
  expect(d.m).toEqual({ __type: 'Map', entries: [['a', 1]] });
  expect(d.s).toEqual({ __type: 'Set', values: [1, 2] });
  expect(d.b).toBe('5n');
  expect(d.f).toBe('[function named]');
  expect(d.y).toBe('[Symbol(q)]');
  expect(d.d).toBe('1970-01-01T00:00:00.000Z');
  expect(d.e).toEqual({ __type: 'Error', name: 'Error', message: 'nope' });
  expect(d.u).toBe('[undefined]');
  expect(d.n).toBe('[NaN]');
});

test('DOM nodes become their tag text', () => expect(preview(document.createElement('button')).summary).toBe('<button>'));

test('DOM nodes inside data are not walked', () => {
  const p = preview({ el: document.createElement('div') });
  expect(p.data).toEqual({ el: '<div>' });
});
