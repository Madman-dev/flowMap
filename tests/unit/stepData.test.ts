// What an expanded step shows: secrets in addresses must be masked like secrets anywhere else.
import { test, expect } from 'vitest';
import { stepSections } from '../../src/panel/components/stepData';
import { navigationStep, requestStep } from './helpers';

test('request sections: the address is shown with secrets masked, and its values are listed for reveal', () => {
  const sections = stepSections(requestStep({ url: 'http://localhost:5173/api/items?token=abc123&page=2' }));
  expect(sections[0]).toMatchObject({ id: 'address', text: 'http://localhost:5173/api/items?token=••••••&page=2' });
  expect(sections[1]).toMatchObject({ id: 'query', data: { token: { __masked: true, value: 'abc123' }, page: '2' } });
  expect(JSON.stringify(sections.map((s) => s.text))).not.toContain('abc123');
});

test('a request address without extra values has no such section', () => {
  const ids = stepSections(requestStep({ url: 'http://localhost:5173/api/items' })).map((s) => s.id);
  expect(ids).toEqual(['address', 'headers', 'body']);
});

test('navigation sections mask secrets in both addresses', () => {
  const [section] = stepSections(navigationStep('http://localhost:5173/a?session=S1', 'http://localhost:5173/b?token=T1'));
  expect(JSON.stringify(section)).not.toContain('S1');
  expect(JSON.stringify(section)).not.toContain('T1');
  expect(section.data).toMatchObject({ from: 'http://localhost:5173/a?session=••••••', to: 'http://localhost:5173/b?token=••••••' });
});
