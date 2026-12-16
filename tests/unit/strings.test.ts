// The exact copy of step sentences, detail lines and story titles (plan, Task 3).
import { test, expect } from 'vitest';
import { stepDetail, stepSentence, storyTitle, withLocation } from '../../src/panel/strings';
import { actionStep, errorStep, handlerStep, navigationStep, redrawStep, requestStep, responseStep, stateStep, story } from './helpers';

test('action click', () => {
  const s = actionStep();
  expect(stepSentence(s)).toBe('You clicked "Add to cart"');
  expect(stepDetail(s)).toBe('button in ProductCard');
});

test('action detail omits " in …" when there is no component', () => {
  expect(stepDetail(actionStep({ react: null, tag: 'button' }))).toBe('button');
  expect(stepDetail(actionStep({ react: { component: null, componentPath: [], handler: null, location: null } }))).toBe('button');
});

test('action submit, enter and change', () => {
  expect(stepSentence(actionStep({ kind: 'submit', label: 'Log in' }))).toBe('You submitted "Log in"');
  expect(stepSentence(actionStep({ kind: 'enter', label: 'Email', tag: 'input' }))).toBe('You pressed Enter in "Email"');
  expect(stepSentence(actionStep({ kind: 'change', label: 'Size', tag: 'select' }))).toBe('You changed "Size"');
  expect(stepDetail(actionStep({ kind: 'change', label: 'Size', tag: 'select' }))).toBe('select in ProductCard');
});

test('named handler', () => {
  const s = handlerStep({ prop: 'onClick', name: 'handleAddToCart' });
  expect(stepSentence(s)).toBe('This function ran');
  expect(stepDetail(s)).toBe('handleAddToCart()');
});

test('handler location is appended by withLocation, once the lookup resolved', () => {
  const s = handlerStep({ prop: 'onClick', name: 'handleAddToCart' });
  expect(withLocation(stepDetail(s), { file: 'src/ProductCard.tsx', line: 97 })).toBe('handleAddToCart() · src/ProductCard.tsx:97');
  expect(withLocation(stepDetail(s), null)).toBe('handleAddToCart()');
});

test('anonymous handler', () => {
  expect(stepDetail(handlerStep({ prop: 'onClick', name: null }, 'ProductCard'))).toBe('a click handler in ProductCard');
  expect(stepDetail(handlerStep({ prop: 'onSubmit', name: null }, 'LoginForm'))).toBe('a submit handler in LoginForm');
  expect(stepDetail(handlerStep({ prop: 'onClick', name: null }, null))).toBe('a click handler');
});

test('state: one change shows before → after, several show a count', () => {
  const one = stateStep([{ index: 0, before: '2 items', after: '3 items' }]);
  expect(stepSentence(one)).toBe('Saved data changed');
  expect(stepDetail(one)).toBe('ProductCard: 2 items → 3 items');
  const two = stateStep([{ index: 0, before: '2 items', after: '3 items' }, { index: 1, before: '""', after: '"Added"' }]);
  expect(stepDetail(two)).toBe('ProductCard: 2 values changed');
});

test('redraw counts distinct component names', () => {
  const s = redrawStep(['ProductCard', 'CartBadge', 'Button', 'Button', 'Button']);
  expect(stepSentence(s)).toBe('The screen updated');
  expect(stepDetail(s)).toBe('3 components redrawn');
  expect(stepDetail(redrawStep(['Button', 'Button']))).toBe('1 component redrawn');
});

test('cross-origin request shows the full URL; same-origin shows path and query', () => {
  expect(stepSentence(requestStep())).toBe('A request was sent');
  const page = 'http://localhost:5173/';
  expect(stepDetail(requestStep({ method: 'POST', url: 'http://localhost:5173/api/cart' }), page)).toBe('POST /api/cart');
  expect(stepDetail(requestStep({ method: 'GET', url: 'http://localhost:5173/api/items?page=2' }), page)).toBe('GET /api/items?page=2');
  expect(stepDetail(requestStep({ method: 'GET', url: 'https://api.example.com/v1/items?page=2' }), page)).toBe('GET https://api.example.com/v1/items?page=2');
});

test('successful response', () => {
  const s = responseStep({ status: 200, durationMs: 42 });
  expect(stepSentence(s)).toBe('The server answered');
  expect(stepDetail(s)).toBe('200 · 42 ms');
});

test('failed response: message from the body, else the status text', () => {
  const withBody = responseStep({ status: 500, statusText: 'Internal Server Error', body: { kind: 'json', text: '{"error":"Out of stock"}' } });
  expect(stepSentence(withBody)).toBe('The server said no');
  expect(stepDetail(withBody)).toBe('500 · Out of stock');
  expect(stepDetail(responseStep({ status: 404, statusText: 'Not Found', body: { kind: 'json', text: '{"message":"No such item"}' } }))).toBe('404 · No such item');
  expect(stepDetail(responseStep({ status: 500, statusText: 'Internal Server Error', body: { kind: 'text', text: 'oops' } }))).toBe('500 · Internal Server Error');
  expect(stepDetail(responseStep({ status: 502, statusText: 'Bad Gateway', body: { kind: 'json', text: '{"error":' } }))).toBe('502 · Bad Gateway');
});

test('response with a failure', () => {
  const s = responseStep({ status: 0, statusText: '', failure: 'Failed to fetch' });
  expect(stepSentence(s)).toBe('The request never got an answer');
  expect(stepDetail(s)).toBe('Failed to fetch');
});

test('navigation', () => {
  const s = navigationStep('http://localhost:5173/', 'http://localhost:5173/products/82?x=1');
  expect(stepSentence(s)).toBe('The page address changed');
  expect(stepDetail(s)).toBe('/ → /products/82?x=1');
});

test('errors', () => {
  expect(stepSentence(errorStep('uncaught', 'Boom'))).toBe('The code crashed here');
  expect(stepSentence(errorStep('rejection', "Cannot read properties of undefined (reading 'id')"))).toBe('The code crashed here');
  expect(stepDetail(errorStep('uncaught', 'Boom'))).toBe('Boom');
  expect(withLocation(stepDetail(errorStep('uncaught', 'Boom')), { file: 'src/ProductCard.tsx', line: 31 })).toBe('Boom · src/ProductCard.tsx:31');
  expect(stepSentence(errorStep('console', 'Something odd'))).toBe('An error was logged');
  expect(stepDetail(errorStep('console', 'Something odd'))).toBe('Something odd');
});

test('story titles: action, load, navigation, background', () => {
  expect(storyTitle(story('action', [actionStep(), handlerStep({ prop: 'onClick', name: 'handleAddToCart' })]))).toBe('Clicked "Add to cart"');
  expect(storyTitle(story('action', [actionStep({ kind: 'click', label: 'Log in' }), actionStep({ kind: 'submit', label: 'Log in' })]))).toBe('Clicked "Log in"');
  expect(storyTitle(story('action', [actionStep({ kind: 'submit', label: 'Log in' })]))).toBe('Submitted "Log in"');
  expect(storyTitle(story('action', [actionStep({ kind: 'enter', label: 'Email' })]))).toBe('Pressed Enter in "Email"');
  expect(storyTitle(story('action', [actionStep({ kind: 'change', label: 'Size' })]))).toBe('Changed "Size"');
  expect(storyTitle(story('load', [redrawStep(['App'])], 'http://localhost:5173/'))).toBe('Opened /');
  expect(storyTitle(story('navigation', [navigationStep('http://localhost:5173/', 'http://localhost:5173/products/82')], 'http://localhost:5173/products/82'))).toBe('Went to /products/82');
  expect(storyTitle(story('background', [requestStep()]))).toBe('Background activity');
});

test('a secret in a request address is masked in the detail line', () => {
  expect(stepDetail(requestStep({ method: 'GET', url: 'http://localhost:5173/api/items?token=abc123&page=2' }), 'http://localhost:5173/')).toBe('GET /api/items?token=••••••&page=2');
  expect(stepDetail(requestStep({ method: 'GET', url: 'https://api.example.com/v1?api_key=K' }), 'http://localhost:5173/')).toBe('GET https://api.example.com/v1?api_key=••••••');
});

test('a secret in a page address is masked in navigation details and story titles', () => {
  expect(stepDetail(navigationStep('http://localhost:5173/', 'http://localhost:5173/cb?token=abc'))).toBe('/ → /cb?token=••••••');
  expect(storyTitle(story('load', [], 'http://localhost:5173/cb?token=abc'))).toBe('Opened /cb?token=••••••');
  expect(storyTitle(story('navigation', [], 'http://localhost:5173/cb?token=abc'))).toBe('Went to /cb?token=••••••');
});
