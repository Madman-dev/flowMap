// User actions: capture-phase listeners on window, element labels, and the "current action".
import type { RawEvent } from '../shared/events';
import { enter } from './context';
import type { ReactBridge } from './react';
import { guard } from './util';

type ActionInput = Omit<Extract<RawEvent, { type: 'action' }>, 'id' | 't'>;
/** Emits an action event and returns its id (the recorder sets actionId = id), or null when not recording. */
export type EmitAction = (e: ActionInput) => number | null;

const INTERACTIVE = 'button, a[href], [role="button"], [role="link"], [role="menuitem"], [role="tab"], input, select, textarea, label, summary';
const HANDLER_PROP = { click: 'onClick', submit: 'onSubmit', change: 'onChange', enter: 'onKeyDown' } as const;

export function installActions(emitAction: EmitAction, isRecording: () => boolean, react: ReactBridge): void {
  const on = guard(isRecording);

  const record = (kind: ActionInput['kind'], event: Event, element: Element) => {
    try {
      const target = event.target;
      const reactTarget = react.target(target, HANDLER_PROP[kind]);
      const id = emitAction({ type: 'action', actionId: null, kind, label: labelOf(element), tag: element.tagName.toLowerCase(), react: reactTarget });
      if (id !== null) enter(id);
    } catch { /* never reaches the page */ }
  };

  const listen = (type: string, fn: (event: Event) => void) => {
    try {
      window.addEventListener(type, (event) => {
        if (!on()) return;
        try { fn(event); } catch { /* ignore */ }
      }, true);
    } catch { /* ignore */ }
  };

  listen('click', (event) => {
    const target = asElement(event.target);
    if (!target) return;
    record('click', event, target.closest(INTERACTIVE) ?? target);
  });
  listen('submit', (event) => {
    const form = asElement(event.target);
    if (form) record('submit', event, form);
  });
  listen('change', (event) => {
    const el = asElement(event.target);
    if (!el) return;
    const tag = el.tagName.toLowerCase();
    const type = tag === 'input' ? String((el as HTMLInputElement).type).toLowerCase() : '';
    if (tag === 'select' || type === 'checkbox' || type === 'radio') record('change', event, el);
  });
  listen('keydown', (event) => {
    if ((event as KeyboardEvent).key !== 'Enter') return;
    const el = asElement(event.target);
    if (el && el.tagName.toLowerCase() === 'input') record('enter', event, el);
  });
}

function asElement(target: EventTarget | null): Element | null {
  const node = target as Node | null;
  if (!node) return null;
  if (node.nodeType === 1) return node as Element;
  return node.parentElement ?? null; // a text node
}

function clean(text: unknown): string {
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
}

const cut = (text: string) => (text.length > 40 ? text.slice(0, 40) : text);

/** aria-label, else trimmed innerText (40 characters), else value, placeholder, name, else <tag>. */
export function labelOf(element: Element): string {
  try {
    const aria = clean(element.getAttribute('aria-label'));
    if (aria) return cut(aria);
    const tag = element.tagName.toLowerCase();
    const isField = tag === 'input' || tag === 'select' || tag === 'textarea';
    if (isField) {
      // A field's own text is empty or its options; its <label> names it.
      const labels = (element as HTMLInputElement).labels;
      const label = labels && labels.length > 0 ? clean((labels[0] as HTMLElement).innerText) : '';
      if (label) return cut(label);
    } else {
      const text = clean((element as HTMLElement).innerText);
      if (text) return cut(text);
    }
    // Typed values are user data (passwords, e-mail): only button-like inputs use their value.
    const type = tag === 'input' ? String((element as HTMLInputElement).type).toLowerCase() : '';
    if (type === 'button' || type === 'submit' || type === 'reset') {
      const value = clean((element as HTMLInputElement).value);
      if (value) return cut(value);
    }
    for (const attr of ['placeholder', 'name']) {
      const v = clean(element.getAttribute(attr));
      if (v) return cut(v);
    }
    return `<${tag}>`;
  } catch {
    return '<element>';
  }
}
