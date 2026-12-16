// React: sharing the developer hook, clicked element → component and handler, commit diff.
//
// Hook sharing. React reports only to `__REACT_DEVTOOLS_GLOBAL_HOOK__`, and React DevTools
// installs its own hook only if `window` has no *own* property of that name. So:
// - when no hook exists yet, the recorder defines a get/set accessor on Window.prototype (not on
//   window): React finds the recorder's minimal hook through it, and a DevTools-like tool that
//   loads later still sees no own property and installs normally, shadowing the accessor;
// - at each check point (first DOM mutation, DOMContentLoaded, start of recording) the active hook
//   is compared with the recorder's; another tool's hook is wrapped once: `inject` and
//   `onCommitFiberRoot` call the original first, always, then notify the recorder;
// - a hook assigned through the accessor's setter is adopted and wrapped the same way.
import type { EmitInput } from './util';
import type { RawLocation, ReactTarget } from '../shared/events';
import { preview } from '../shared/preview';
import { parseStack } from '../shared/stack';
import { current } from './context';
import { guard, safeEmit, type Emit } from './util';

const HOOK = '__REACT_DEVTOOLS_GLOBAL_HOOK__';

// Fiber tags (stable across React 16–19).
const FunctionComponent = 0;
const ClassComponent = 1;
const ForwardRef = 11;
const MemoComponent = 14;
const SimpleMemoComponent = 15;
const PerformedWork = 1;
const MAX_FIBERS = 20000;

export interface ReactBridge {
  info(): { version: string; dev: boolean } | null;
  check(): void;
  target(start: EventTarget | null, prop: string): ReactTarget | null;
  onRenderer(listener: () => void): void;
}

type AnyRecord = Record<string, any>;

export function installReact(emit: Emit, isRecording: () => boolean): ReactBridge {
  const on = guard(isRecording);
  const send = (e: EmitInput) => safeEmit(emit, e);
  const renderers: AnyRecord[] = [];
  const wrapped = new WeakSet<object>();
  const rendererListeners: (() => void)[] = [];
  let adopted: unknown;
  let nextId = 0;

  function noteRenderer(internals: unknown): void {
    if (!internals || typeof internals !== 'object' || renderers.includes(internals as AnyRecord)) return;
    renderers.push(internals as AnyRecord);
    for (const l of rendererListeners) try { l(); } catch { /* ignore */ }
  }

  const ownHook: AnyRecord = {
    supportsFiber: true,
    renderers: new Map<number, unknown>(),
    inject(internals: unknown) {
      const id = ++nextId;
      try { ownHook.renderers.set(id, internals); noteRenderer(internals); } catch { /* ignore */ }
      return id;
    },
    onCommitFiberRoot(_id: unknown, root: unknown) {
      try { onCommit(root); } catch { /* never reaches React */ }
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  };

  function wrapForeign(hook: unknown): void {
    if (!hook || typeof hook !== 'object' || hook === ownHook || wrapped.has(hook)) return;
    wrapped.add(hook);
    const h = hook as AnyRecord;
    try {
      const existing = h.renderers;
      if (existing && typeof existing.forEach === 'function') existing.forEach((internals: unknown) => noteRenderer(internals));
    } catch { /* ignore */ }
    try {
      const originalInject = h.inject;
      if (typeof originalInject === 'function') {
        h.inject = function (this: unknown, internals: unknown) {
          const id = originalInject.apply(this, arguments as unknown as unknown[]);
          try { noteRenderer(internals); } catch { /* ignore */ }
          return id;
        };
      }
    } catch { /* frozen hook: renderers are still read at each check point */ }
    try {
      const originalCommit = h.onCommitFiberRoot;
      h.onCommitFiberRoot = function (this: unknown, _id: unknown, root: unknown) {
        const result = typeof originalCommit === 'function' ? originalCommit.apply(this, arguments as unknown as unknown[]) : undefined;
        try { onCommit(root); } catch { /* ignore */ }
        return result;
      };
    } catch { /* frozen hook */ }
  }

  // Install: wrap an existing hook, or offer ours through an accessor on Window.prototype.
  try {
    const w = window as unknown as AnyRecord;
    if (HOOK in w) {
      wrapForeign(w[HOOK]);
    } else {
      Object.defineProperty(Window.prototype, HOOK, {
        configurable: true,
        enumerable: false,
        get() { return adopted !== undefined ? adopted : ownHook; },
        set(value: unknown) {
          adopted = value;
          try { wrapForeign(value); } catch { /* ignore */ }
        },
      });
    }
  } catch { /* no hook sharing: component steps unavailable */ }

  function check(): void {
    try {
      const active = (window as unknown as AnyRecord)[HOOK];
      if (active && active !== ownHook) {
        wrapForeign(active);
        const existing = active.renderers;
        if (existing && typeof existing.forEach === 'function') existing.forEach((internals: unknown) => noteRenderer(internals));
      }
    } catch { /* ignore */ }
  }

  function info(): { version: string; dev: boolean } | null {
    const r = renderers.find((x) => x && x.rendererPackageName === 'react-dom') ?? renderers.find((x) => x && typeof x.version === 'string');
    if (!r) return null;
    return { version: String(r.version ?? ''), dev: r.bundleType === 1 };
  }

  // ---------- commits ----------

  function onCommit(root: unknown): void {
    if (!on()) return;
    const top = root && (root as AnyRecord).current;
    if (!top) return;
    const rendered: string[] = [];
    const mounted: string[] = [];
    const states: EmitInput[] = [];
    const actionId = current();
    const stack: AnyRecord[] = [top];
    let visited = 0;
    while (stack.length > 0) {
      const fiber = stack.pop()!;
      if (++visited > MAX_FIBERS) break;
      const alternate = fiber.alternate as AnyRecord | null;
      const tag = fiber.tag;
      if (tag === FunctionComponent || tag === ClassComponent || tag === ForwardRef || tag === SimpleMemoComponent) {
        const didMount = alternate === null || alternate === undefined;
        if (didMount || (fiber.flags & PerformedWork) === PerformedWork) {
          const name = nameOf(fiber) ?? 'Anonymous';
          rendered.push(name);
          if (didMount) mounted.push(name);
          else {
            const changes = diffState(fiber, alternate!, tag === ClassComponent);
            if (changes.length > 0) states.push({ type: 'state', actionId, component: name, componentPath: pathFrom(fiber), changes });
          }
        }
      }
      // A subtree React did not visit in this render keeps the very same child fibers: skip it.
      const child = fiber.child as AnyRecord | null;
      if (child && !(alternate && alternate.child === child)) {
        const children: AnyRecord[] = [];
        for (let c: AnyRecord | null = child; c; c = c.sibling) children.push(c);
        for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
      }
    }
    for (const s of states) send(s);
    if (rendered.length > 0) send({ type: 'redraw', actionId, components: rendered, mounted });
  }

  function diffState(fiber: AnyRecord, alternate: AnyRecord, isClass: boolean) {
    const changes: { index: number; before: ReturnType<typeof preview>; after: ReturnType<typeof preview> }[] = [];
    if (isClass) {
      if (fiber.memoizedState !== alternate.memoizedState) changes.push({ index: 0, before: preview(alternate.memoizedState), after: preview(fiber.memoizedState) });
      return changes;
    }
    let hook = fiber.memoizedState as AnyRecord | null;
    let old = alternate.memoizedState as AnyRecord | null;
    let index = 0;
    let guardCount = 0;
    while (hook && typeof hook === 'object' && guardCount++ < 500) {
      if (hook.queue !== null && hook.queue !== undefined) {
        if (old && hook.memoizedState !== old.memoizedState) {
          changes.push({ index, before: preview(old.memoizedState), after: preview(hook.memoizedState) });
        }
        index++;
      }
      hook = hook.next ?? null;
      old = old ? old.next ?? null : null;
    }
    return changes;
  }

  // ---------- clicked element → React ----------

  let propsKey: string | null = null;
  let fiberKey: string | null = null;

  function keyOf(node: object, prefix: string): string | null {
    for (const k of Object.keys(node)) if (k.startsWith(prefix)) return k;
    return null;
  }
  function propsOf(node: AnyRecord): AnyRecord | null {
    if (propsKey && propsKey in node) return node[propsKey];
    const k = keyOf(node, '__reactProps$');
    if (!k) return null;
    propsKey = k;
    return node[k];
  }
  function fiberOf(node: AnyRecord): AnyRecord | null {
    if (fiberKey && fiberKey in node) return node[fiberKey];
    const k = keyOf(node, '__reactFiber$');
    if (!k) return null;
    fiberKey = k;
    return node[k];
  }

  function target(start: EventTarget | null, prop: string): ReactTarget | null {
    if (renderers.length === 0) return null;
    let handlerNode: AnyRecord | null = null;
    let handler: unknown = null;
    let firstFiber: AnyRecord | null = null;
    for (let n = start as AnyRecord | null, depth = 0; n && depth < 200; n = n.parentNode, depth++) {
      if (!firstFiber) firstFiber = fiberOf(n);
      const props = propsOf(n);
      if (props && typeof props[prop] === 'function') { handlerNode = n; handler = props[prop]; break; }
    }
    const hostFiber = handlerNode ? fiberOf(handlerNode) : firstFiber;
    if (!hostFiber) return null;
    const componentPath = pathFrom(hostFiber.return);
    let name: string | null = null;
    if (typeof handler === 'function') {
      name = String((handler as Function).name || '').replace(/^bound /, '');
      if (name === '' || name === prop) name = null; // `onClick={() => …}` is named after the prop by JS
    }
    return {
      component: componentPath[0] ?? null,
      componentPath,
      handler: handler ? { prop, name } : null,
      location: handler ? locate(hostFiber, prop, handler) : null,
    };
  }

  // Where the handler was attached: the outermost fiber that received this same function as `prop`
  // (for <Button onClick={handleAddToCart}>, the Button element created in ProductCard).
  function locate(hostFiber: AnyRecord, prop: string, handler: unknown): RawLocation | null {
    let owner = hostFiber;
    for (let f = hostFiber.return as AnyRecord | null, i = 0; f && i < 50; f = f.return, i++) {
      const props = f.memoizedProps;
      if (props && typeof props === 'object' && props[prop] === handler) owner = f;
      else if (f.tag === FunctionComponent || f.tag === ClassComponent || f.tag === ForwardRef || f.tag === SimpleMemoComponent || f.tag === MemoComponent) break;
    }
    return sourceOf(owner) ?? (owner !== hostFiber ? sourceOf(hostFiber) : null);
  }

  function sourceOf(fiber: AnyRecord): RawLocation | null {
    try {
      const src = fiber._debugSource;
      if (src && typeof src.fileName === 'string' && typeof src.lineNumber === 'number') {
        return { url: src.fileName, line: src.lineNumber, column: typeof src.columnNumber === 'number' ? src.columnNumber : 1, original: true };
      }
      const debugStack = fiber._debugStack;
      if (debugStack && typeof debugStack === 'object') {
        const E = Error as unknown as { prepareStackTrace?: unknown };
        const prev = E.prepareStackTrace;
        let text: unknown;
        try { E.prepareStackTrace = undefined; text = debugStack.stack; } finally { E.prepareStackTrace = prev; }
        if (typeof text === 'string') {
          const frame = parseStack(text).find((f) => !isLibraryUrl(f.url));
          if (frame) return { url: frame.url, line: frame.line, column: frame.column, original: false };
        }
      }
    } catch { /* ignore */ }
    return null;
  }

  return {
    info,
    check,
    target: (start, prop) => { try { return target(start, prop); } catch { return null; } },
    onRenderer: (listener) => { rendererListeners.push(listener); },
  };
}

function isLibraryUrl(url: string): boolean {
  return /\/node_modules\/|^chrome-extension:|^node:|\/react(-dom)?(\.|-|@|\/)[^/]*$|react-jsx|react_jsx|\/react-dom|\/react\.|scheduler/i.test(url);
}

function nameOfType(type: any): string | null {
  if (!type) return null;
  if (typeof type === 'function') return type.displayName || type.name || null;
  if (typeof type === 'object') {
    if (typeof type.displayName === 'string' && type.displayName) return type.displayName;
    if (type.render) return nameOfType(type.render);
    if (type.type) return nameOfType(type.type);
  }
  return null;
}

function nameOf(fiber: AnyRecord): string | null {
  try {
    const fromElement = fiber.elementType && typeof fiber.elementType === 'object' && fiber.elementType.displayName;
    return (typeof fromElement === 'string' && fromElement) || nameOfType(fiber.type);
  } catch { return null; }
}

/** Up to 3 nearest component names from `fiber` upward (inclusive), nearest first. */
function pathFrom(fiber: AnyRecord | null): string[] {
  const path: string[] = [];
  for (let f = fiber, i = 0; f && path.length < 3 && i < 500; f = f.return, i++) {
    const tag = f.tag;
    if (tag !== FunctionComponent && tag !== ClassComponent && tag !== ForwardRef && tag !== MemoComponent && tag !== SimpleMemoComponent) continue;
    const name = nameOf(f);
    if (!name) continue;
    if (path[path.length - 1] !== name) path.push(name);
  }
  return path;
}
