// The side panel. One engine per tab keeps each tab's stories for as long as the panel is open;
// the connection feeds raw events in, a 250 ms tick lets stories settle, and everything the user
// reads comes from strings.ts and glossary.ts.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createConnection, type ConnState } from './connection';
import { anyResolved } from './locate';
import { createEngine, type Engine } from './story/engine';
import type { Step } from './story/types';
import { S } from './strings';
import { ActionList } from './components/ActionList';
import { Badge } from './components/Badge';
import { EmptyState } from './components/EmptyState';
import { Timeline } from './components/Timeline';
import { NotifyContext } from './components/useLocated';

const TICK_MS = 250;

function tabIdOf(state: ConnState): number | null {
  return 'tabId' in state && typeof state.tabId === 'number' ? state.tabId : null;
}

export function App() {
  const [conn, setConn] = useState<ConnState>({ status: 'connecting' });
  const [, setVersion] = useState(0);
  // The story the user picked, and the steps they expanded, per tab. Nothing is persisted.
  const [picked, setPicked] = useState<Record<number, string>>({});
  const [openSteps, setOpenSteps] = useState<ReadonlySet<string>>(new Set());
  // One engine per tab, for as long as the panel is open: stories survive reloads and tab switches.
  const engines = useRef(new Map<number, Engine>());
  const connection = useRef<ReturnType<typeof createConnection> | null>(null);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    const engineFor = (tabId: number): Engine => {
      let engine = engines.current.get(tabId);
      if (!engine) {
        engine = createEngine();
        engines.current.set(tabId, engine);
      }
      return engine;
    };
    connection.current = createConnection(setConn, (tabId, events) => {
      engineFor(tabId).push(events);
      bump();
    });
    // Stories settle by time. The tick also reaches open stories that are not listed yet (a load
    // story with no step), so it runs while the panel is open and re-renders only on a change.
    const timer = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const engine of engines.current.values()) {
        const before = engine.stories();
        engine.tick(now);
        if (engine.stories() !== before) changed = true;
      }
      if (changed) bump();
    }, TICK_MS);
    const onRemoved = (tabId: number) => {
      if (engines.current.delete(tabId)) bump();
    };
    chrome.tabs.onRemoved.addListener(onRemoved);
    return () => {
      clearInterval(timer);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      connection.current?.dispose();
      connection.current = null;
    };
  }, [bump]);

  const tabId = tabIdOf(conn);
  const engine = tabId === null ? undefined : engines.current.get(tabId);
  const stories = engine?.stories() ?? [];
  const page = engine?.page() ?? null;
  const url = 'url' in conn ? conn.url : '';
  const paused = conn.status === 'paused';
  const live = conn.status === 'recording' || paused;

  // The newest story is selected unless the user picked another one that still exists.
  const pickedId = tabId === null ? undefined : picked[tabId];
  const selected = stories.find((s) => s.id === pickedId) ?? stories[0] ?? null;
  const stepKey = (step: Step) => `${tabId}/${step.id}`;
  const toggle = (step: Step) => {
    setOpenSteps((prev) => {
      const next = new Set(prev);
      const key = stepKey(step);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };
  const clear = () => {
    engine?.clear();
    if (tabId !== null) setPicked((p) => { const { [tabId]: _gone, ...rest } = p; return rest; });
    setOpenSteps((prev) => new Set([...prev].filter((k) => !k.startsWith(`${tabId}/`))));
    bump();
  };

  const emptyKind =
    conn.status === 'needs-reload' ? 'needs-reload'
    : conn.status === 'unsupported' ? 'unsupported'
    : stories.length > 0 ? null
    : conn.status === 'connecting' ? 'connecting'
    : conn.status === 'recording' ? 'empty'
    : null;

  return (
    <NotifyContext.Provider value={bump}>
      <main className="app">
        {/* The raw connection state, for tests and assistive tools; the visible wording is below. */}
        <p className="sr-only" data-testid="status" data-status={conn.status} data-tab-id={tabId ?? ''} data-url={url} aria-hidden="true">
          {conn.status}
        </p>
        {live && page && <Badge full={page.react?.dev === true || anyResolved()} usesReact={page.react !== null} />}
        {live && (
          <div className="controls" role="group" aria-label={S.appName}>
            <button type="button" className="button" data-testid="pause" onClick={() => connection.current?.setPaused(!paused)}>
              {paused ? S.resume : S.pause}
            </button>
            <button type="button" className="button" data-testid="clear" disabled={stories.length === 0} onClick={clear}>{S.clear}</button>
          </div>
        )}
        {paused && (
          <div className="banner" role="status" data-testid="paused-banner">
            <strong>{S.pausedBanner}</strong>
            <span>{S.pausedNote}</span>
          </div>
        )}
        {emptyKind && <EmptyState kind={emptyKind} onReload={() => connection.current?.reload()} />}
        {stories.length > 0 && (
          <>
            <ActionList stories={stories} selectedId={selected?.id ?? null} onSelect={(id) => tabId !== null && setPicked((p) => ({ ...p, [tabId]: id }))} />
            {selected && <Timeline story={selected} isOpen={(s) => openSteps.has(stepKey(s))} onToggle={toggle} pageUrl={page?.url ?? (url || undefined)} />}
          </>
        )}
      </main>
    </NotifyContext.Provider>
  );
}
