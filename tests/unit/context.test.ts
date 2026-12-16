import { test, expect } from 'vitest';
import { enter, current } from '../../src/recorder/context';

const macrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

test('enter(5) makes current() 5 through microtasks and null after a macrotask', async () => {
  expect(current()).toBe(null);
  enter(5);
  expect(current()).toBe(5);
  await Promise.resolve();
  expect(current()).toBe(5);
  await Promise.resolve().then(() => Promise.resolve());
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  expect(current()).toBe(5);
  await macrotask();
  expect(current()).toBe(null);
});

test('a later enter replaces the current id and gets its own clearing', async () => {
  enter(1);
  enter(2);
  expect(current()).toBe(2);
  await macrotask();
  expect(current()).toBe(null);
  enter(3);
  expect(current()).toBe(3);
  await macrotask();
  expect(current()).toBe(null);
});
