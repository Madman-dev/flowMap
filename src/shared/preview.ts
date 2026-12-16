// Safe summary and serialisation of arbitrary values (React state, request data).
// Never throws, never invokes getters, never walks DOM nodes, and stays within fixed size limits.
import type { Preview } from './events';

export const LIMITS = { depth: 4, keys: 50, items: 100, chars: 500, nodes: 5000 } as const;
const CUT = '…';

interface Walk { nodes: number; ancestors: Set<object> }

export function preview(value: unknown): Preview {
  let summary: string;
  let data: unknown;
  try { summary = summarize(value); } catch { summary = '[unreadable]'; }
  try { data = toData(value, 1, { nodes: 0, ancestors: new Set() }); } catch { data = '[unreadable]'; }
  return { summary, data };
}

function tagOf(value: object): string {
  try { return Object.prototype.toString.call(value).slice(8, -1); } catch { return 'Object'; }
}

function isNode(value: object): boolean {
  try {
    if (typeof Node !== 'undefined' && value instanceof Node) return true;
  } catch { /* exotic object */ }
  const tag = tagOf(value);
  return /^(HTML\w*Element|SVG\w*Element|Element|Text|Comment|Document|DocumentFragment|ShadowRoot)$/.test(tag);
}

function nodeText(node: any): string {
  try {
    if (node.nodeType === 1 && typeof node.tagName === 'string') return `<${node.tagName.toLowerCase()}>`;
    return String(node.nodeName).toLowerCase();
  } catch { return '<node>'; }
}

function reactElementText(value: any): string | null {
  try {
    const t = value.$$typeof;
    if (typeof t !== 'symbol' || !String(t.description).startsWith('react.')) return null;
    const type = value.type;
    const name = typeof type === 'string' ? type : (type && (type.displayName || type.name)) || 'Component';
    return `<${name} />`;
  } catch { return null; }
}

function ctorName(value: object): string | null {
  try {
    const proto = Object.getPrototypeOf(value);
    if (proto === null || proto === Object.prototype) return null;
    const desc = Object.getOwnPropertyDescriptor(proto, 'constructor');
    const ctor = desc && 'value' in desc ? desc.value : null;
    const name = typeof ctor === 'function' ? ctor.name : '';
    return name && name !== 'Object' ? name : null;
  } catch { return null; }
}

function ownKeys(value: object): string[] {
  try { return Object.keys(value); } catch { return []; }
}

function shortString(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) + CUT : s;
}

function summarize(value: unknown): string {
  switch (typeof value) {
    case 'string': return JSON.stringify(shortString(value, 40));
    case 'number': return Object.is(value, -0) ? '0' : String(value);
    case 'bigint': return `${value}n`;
    case 'boolean': return String(value);
    case 'undefined': return 'undefined';
    case 'symbol': return String(value);
    case 'function': return 'function';
  }
  if (value === null) return 'null';
  const obj = value as object;
  if (Array.isArray(obj)) {
    let n = 0;
    try { n = obj.length; } catch { /* revoked proxy */ }
    return n === 1 ? '1 item' : `${n} items`;
  }
  if (isNode(obj)) return nodeText(obj);
  const react = reactElementText(obj);
  if (react) return react;
  const tag = tagOf(obj);
  try {
    switch (tag) {
      case 'Map': return `Map(${(obj as Map<unknown, unknown>).size})`;
      case 'Set': return `Set(${(obj as Set<unknown>).size})`;
      case 'WeakMap': case 'WeakSet': case 'WeakRef': case 'Promise': return tag;
      case 'Date': { const d = obj as Date; return isNaN(d.getTime()) ? 'Invalid Date' : d.toISOString(); }
      case 'RegExp': return String(obj);
      case 'Error': { const e = obj as Error; return shortString(`${e.name}: ${e.message}`, 60); }
      case 'ArrayBuffer': return `ArrayBuffer(${(obj as ArrayBuffer).byteLength})`;
    }
    if (ArrayBuffer.isView(obj)) return `${tag}(${(obj as unknown as { length?: number; byteLength: number }).length ?? (obj as ArrayBufferView).byteLength})`;
  } catch { return tag; }
  const keys = ownKeys(obj);
  const shown = keys.slice(0, 4).join(', ');
  const body = keys.length === 0 ? '{}' : `{ ${shown}${keys.length > 4 ? `, ${CUT}` : ''} }`;
  const name = ctorName(obj);
  return name ? `${name} ${body}` : body;
}

function readOwn(obj: object, key: string): { value: unknown } | { getter: true } {
  try {
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (!desc) return { value: undefined };
    if (desc.get || desc.set) return { getter: true };
    return { value: desc.value };
  } catch {
    return { getter: true };
  }
}

function toData(value: unknown, depth: number, walk: Walk): unknown {
  switch (typeof value) {
    case 'string': return shortString(value, LIMITS.chars);
    case 'number': return Number.isFinite(value) ? value : `[${value}]`;
    case 'bigint': return `${value}n`;
    case 'boolean': return value;
    case 'undefined': return '[undefined]';
    case 'symbol': return `[${String(value)}]`;
    case 'function': return `[function${(value as Function).name ? ' ' + (value as Function).name : ''}]`;
  }
  if (value === null) return null;
  const obj = value as object;
  if (++walk.nodes > LIMITS.nodes) return CUT;
  if (isNode(obj)) return nodeText(obj);
  const react = reactElementText(obj);
  if (react) return react;
  if (walk.ancestors.has(obj)) return '[Circular]';
  if (depth > LIMITS.depth) return CUT;

  const tag = tagOf(obj);
  if (tag === 'Date' || tag === 'RegExp' || tag === 'Promise' || tag === 'WeakMap' || tag === 'WeakSet' || tag === 'WeakRef' || tag === 'ArrayBuffer') {
    return summarize(obj);
  }
  try { if (ArrayBuffer.isView(obj)) return summarize(obj); } catch { /* ignore */ }
  if (tag === 'Error') {
    try { const e = obj as Error; return { __type: 'Error', name: String(e.name), message: shortString(String(e.message), LIMITS.chars) }; }
    catch { return '[Error]'; }
  }

  walk.ancestors.add(obj);
  try {
    if (Array.isArray(obj)) {
      const out: unknown[] = [];
      let n = 0;
      try { n = obj.length; } catch { /* revoked proxy */ }
      const shown = Math.min(n, LIMITS.items);
      for (let i = 0; i < shown; i++) {
        const r = readOwn(obj, String(i));
        out.push('getter' in r ? '[getter]' : toData(r.value, depth + 1, walk));
      }
      if (n > LIMITS.items) out.push(`${CUT} ${n - LIMITS.items} more`);
      return out;
    }
    if (tag === 'Map') {
      const entries: unknown[] = [];
      let i = 0;
      for (const [k, v] of obj as Map<unknown, unknown>) {
        if (i++ >= LIMITS.items) { entries.push(CUT); break; }
        entries.push([toData(k, depth + 1, walk), toData(v, depth + 1, walk)]);
      }
      return { __type: 'Map', entries };
    }
    if (tag === 'Set') {
      const values: unknown[] = [];
      let i = 0;
      for (const v of obj as Set<unknown>) {
        if (i++ >= LIMITS.items) { values.push(CUT); break; }
        values.push(toData(v, depth + 1, walk));
      }
      return { __type: 'Set', values };
    }
    const out: Record<string, unknown> = {};
    const keys = ownKeys(obj);
    const shown = Math.min(keys.length, LIMITS.keys);
    for (let i = 0; i < shown; i++) {
      const key = keys[i];
      const r = readOwn(obj, key);
      out[key] = 'getter' in r ? '[getter]' : toData(r.value, depth + 1, walk);
    }
    if (keys.length > LIMITS.keys) out[CUT] = `${keys.length - LIMITS.keys} more`;
    return out;
  } catch {
    return '[unreadable]';
  } finally {
    walk.ancestors.delete(obj);
  }
}
