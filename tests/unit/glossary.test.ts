// The "What does this mean?" notes (plan, Task 3 and the writing rules).
import { test, expect } from 'vitest';
import { explain } from '../../src/panel/glossary';
import { actionStep, errorStep, handlerStep, navigationStep, redrawStep, requestStep, responseStep, stateStep } from './helpers';

const sentences = (text: string) => text.split(/[.!?]+(?:\s+|$)/).filter((s) => s.trim() !== '');
const LISTED_STATUS = [200, 201, 204, 301, 302, 304, 400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504];
const ERROR_MESSAGES = [
  "Cannot read properties of undefined (reading 'id')",
  "Cannot read properties of null (reading 'name')",
  'cartTotal is not defined',
  'items.map is not a function',
  'Failed to fetch',
  `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`,
  'Unexpected token < in JSON at position 0',
  'Maximum update depth exceeded. This can happen when a component calls setState inside useEffect',
];

function allNotes() {
  const notes = [
    ...['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((method) => explain(requestStep({ method }))),
    ...LISTED_STATUS.map((status) => explain(responseStep({ status }))),
    ...[418, 599, 100, 250].map((status) => explain(responseStep({ status }))),
    explain(responseStep({ status: 0, failure: 'Failed to fetch' })),
    ...ERROR_MESSAGES.map((m) => explain(errorStep('uncaught', m))),
    explain(errorStep('uncaught', 'Boom')),
    explain(errorStep('console', 'Something odd')),
    explain(stateStep([{ index: 0, before: 'a', after: 'b' }])),
    explain(redrawStep(['A'])),
    explain(handlerStep({ prop: 'onClick', name: 'go' })),
    explain(requestStep({ method: 'OPTIONS' })),
  ];
  return notes;
}

test('every listed method, status code and error pattern returns a note with non-empty title and text', () => {
  const notes = allNotes();
  for (const note of notes) {
    expect(note).not.toBeNull();
    expect(note!.title.trim()).not.toBe('');
    expect(note!.text.trim()).not.toBe('');
  }
  expect(explain(requestStep({ method: 'post' }))!.title).toBe('POST request');
});

test('each listed status code has its own note, and each listed error pattern its own', () => {
  const titles = new Set(LISTED_STATUS.map((s) => explain(responseStep({ status: s }))!.title));
  expect(titles.size).toBe(LISTED_STATUS.length);
  const errorTitles = ERROR_MESSAGES.map((m) => explain(errorStep('uncaught', m))!.title);
  expect(new Set(errorTitles).size).toBe(7);   // undefined and null are two notes, the JSON message has two spellings
  expect(explain(errorStep('uncaught', 'Boom'))!.title).toBe('An error');
});

test('unlisted 418 falls back to the 4xx note; unlisted 599 to 5xx', () => {
  expect(explain(responseStep({ status: 418 }))!.title).toBe('A 4xx answer (a problem with the request)');
  expect(explain(responseStep({ status: 599 }))!.title).toBe('A 5xx answer (a problem on the server)');
  expect(explain(responseStep({ status: 226 }))!.title).toBe('A 2xx answer (success)');
  expect(explain(responseStep({ status: 308 }))!.title).toBe('A 3xx answer (redirect)');
});

test('a request that never got an answer has its own note', () => {
  const note = explain(responseStep({ status: 0, failure: 'Failed to fetch' }))!;
  expect(note.title).toBe('The request never got an answer');
});

test('every note is at most 3 sentences', () => {
  for (const note of allNotes()) {
    expect(sentences(note!.text).length, note!.title).toBeLessThanOrEqual(3);
    expect(sentences(note!.text).length, note!.title).toBeGreaterThanOrEqual(1);
  }
});

test('state, redraw and handler steps each return a note; action and navigation steps do not', () => {
  expect(explain(stateStep([{ index: 0, before: 'a', after: 'b' }]))).not.toBeNull();
  expect(explain(redrawStep(['A']))).not.toBeNull();
  expect(explain(handlerStep({ prop: 'onClick', name: null }))).not.toBeNull();
  expect(explain(actionStep())).toBeNull();
  expect(explain(navigationStep('http://a.test/', 'http://a.test/b'))).toBeNull();
});
