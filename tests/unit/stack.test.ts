import { test, expect } from 'vitest';
import { parseStack } from '../../src/shared/stack';

test('parses named, anonymous and async V8 frames', () => {
  const frames = parseStack(`Error\n    at handleAddToCart (http://localhost:5173/src/ProductCard.tsx:12:9)\n    at http://localhost:5173/src/a.js:3:1\n    at async save (http://localhost:5173/src/b.js:7:5)`);
  expect(frames).toEqual([
    { fn: 'handleAddToCart', url: 'http://localhost:5173/src/ProductCard.tsx', line: 12, column: 9, async: false },
    { fn: null, url: 'http://localhost:5173/src/a.js', line: 3, column: 1, async: false },
    { fn: 'save', url: 'http://localhost:5173/src/b.js', line: 7, column: 5, async: true },
  ]);
});

test('returns [] for empty, null-ish or unparseable input', () => {
  expect(parseStack('')).toEqual([]);
  expect(parseStack('nonsense')).toEqual([]);
  expect(parseStack(null as unknown as string)).toEqual([]);
  expect(parseStack(undefined as unknown as string)).toEqual([]);
});

test('keeps query strings in urls and skips frames without a position', () => {
  const frames = parseStack(
    'Error: x\n    at Proxy.<anonymous> (native)\n    at async Promise.all (index 0)\n    at go (http://localhost:5173/src/App.tsx?t=1700:4:2)',
  );
  expect(frames).toEqual([{ fn: 'go', url: 'http://localhost:5173/src/App.tsx?t=1700', line: 4, column: 2, async: false }]);
});
