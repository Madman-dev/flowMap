// What an expanded step carries, as labelled sections ready for display. Everything that can hold a
// secret passes through maskData / maskHeaders / maskBody first.
import type { RawEvent } from '../../shared/events';
import { maskBody, maskData, maskHeaders, maskUrl, queryData } from '../mask';
import type { Step } from '../story/types';
import { S } from '../strings';

export interface Section {
  id: string;
  label: string;
  /** Structured data for the tree. */
  data?: unknown;
  /** Plain text shown instead of a tree. */
  text?: string;
  /** A short line under the data. */
  note?: string;
}

type Body = Extract<RawEvent, { type: 'request' }>['body'];

function bodySection(body: Body, id: string): Section {
  const label = S.sections.body;
  if (body.kind === 'none') return { id, label, text: S.noBody };
  if (body.kind === 'skipped') return { id, label, text: S.bodyNotCaptured(body.reason) };
  const data = maskBody(body);
  if (data === undefined) return { id, label, text: S.noBody };
  return { id, label, data, ...(body.truncated ? { note: S.bodyTruncated } : {}) };
}

export function stepSections(step: Step): Section[] {
  const ev = step.events[0];
  if (!ev) return [];
  switch (ev.type) {
    case 'request': {
      const query = queryData(ev.url);
      return [
        { id: 'address', label: S.sections.address, text: maskUrl(ev.url) },
        ...(query ? [{ id: 'query', label: S.sections.query, data: query }] : []),
        { id: 'headers', label: S.sections.headers, data: maskHeaders(ev.headers) },
        bodySection(ev.body, 'body'),
      ];
    }
    case 'response': {
      if (ev.failure) return [{ id: 'failure', label: S.sections.failure, text: ev.failure }];
      return [
        { id: 'headers', label: S.sections.headers, data: maskHeaders(ev.headers) },
        bodySection(ev.body, 'body'),
      ];
    }
    case 'state':
      return ev.changes.map((c) => ({
        id: `change-${c.index}`,
        label: S.stateValue(c.index),
        data: { [S.before]: maskData(c.before.data), [S.after]: maskData(c.after.data) },
      }));
    case 'action': {
      const react = ev.react;
      if (step.kind === 'handler') {
        return [{
          id: 'handler',
          label: S.sections.handler,
          data: { event: react?.handler?.prop ?? '', function: react?.handler?.name ?? S.anonymousFunction, component: react?.component ?? null },
        }];
      }
      const sections: Section[] = [{ id: 'element', label: S.sections.element, data: { tag: ev.tag, label: ev.label } }];
      if (react && react.componentPath.length > 0) sections.push({ id: 'components', label: S.sections.components, data: react.componentPath });
      return sections;
    }
    case 'redraw': {
      const redrawn = new Set<string>();
      const mounted = new Set<string>();
      for (const e of step.events) {
        if (e.type !== 'redraw') continue;
        for (const c of e.components) redrawn.add(c);
        for (const c of e.mounted) mounted.add(c);
      }
      const sections: Section[] = [{ id: 'redrawn', label: S.sections.redrawn, data: [...redrawn] }];
      if (mounted.size > 0) sections.push({ id: 'mounted', label: S.sections.newOnScreen, data: [...mounted] });
      return sections;
    }
    case 'navigation':
      return [{ id: 'navigation', label: S.sections.navigation, data: { from: maskUrl(ev.from), to: maskUrl(ev.to), via: ev.via } }];
    case 'error':
      return [{ id: 'error', label: S.sections.error, data: { message: ev.message, kind: ev.kind } }];
    default:
      return [];
  }
}

/** The stack to list as a function chain, for steps that have one. */
export function stepStack(step: Step): string | null {
  const ev = step.events[0];
  if (!ev) return null;
  if (ev.type === 'request') return ev.stack;
  if (ev.type === 'error') return ev.stack;
  return null;
}
