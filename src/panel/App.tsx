// Minimal panel (Task 2): connection status and a plain list of story titles with step counts.
// Task 3 replaces the presentation (strings.ts, components, styles). Keep the engine/connection wiring
// and the data-testid hooks the e2e tests use: status (data-status, data-tab-id, data-url), reload,
// stories, story (data-story-id, data-kind, data-open, data-has-error, data-step-kinds), story-title,
// story-steps.
import { useEffect, useRef, useState } from 'react';
import type { RawEvent } from '../shared/events';
import { createConnection, type ConnState } from './connection';
import { createEngine, type Engine } from './story/engine';
import type { Story } from './story/types';

const TICK_MS = 250;

// Temporary titles; Task 3 moves them to storyTitle() in strings.ts with the same wording.
function pathOf(url: string | undefined): string {
  if (!url) return '';
  try { const u = new URL(url); return u.pathname + u.search; } catch { return url; }
}
function title(story: Story): string {
  if (story.kind === 'background') return 'Background activity';
  if (story.kind === 'load') return `Opened ${pathOf(story.url)}`;
  if (story.kind === 'navigation') return `Went to ${pathOf(story.url)}`;
  const action = story.steps[0]?.events[0] as Extract<RawEvent, { type: 'action' }> | undefined;
  if (!action || action.type !== 'action') return 'Action';
  const verb = { click: 'Clicked', submit: 'Submitted', enter: 'Pressed Enter in', change: 'Changed' }[action.kind];
  return `${verb} "${action.label}"`;
}

function tabIdOf(state: ConnState): number | null {
  return 'tabId' in state && typeof state.tabId === 'number' ? state.tabId : null;
}

export function App() {
  const [conn, setConn] = useState<ConnState>({ status: 'connecting' });
  const [, setVersion] = useState(0);
  // One engine per tab, for as long as the panel is open: stories survive reloads and tab switches.
  const engines = useRef(new Map<number, Engine>());
  const connection = useRef<ReturnType<typeof createConnection> | null>(null);

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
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
  }, []);

  const tabId = tabIdOf(conn);
  const stories = tabId === null ? [] : engines.current.get(tabId)?.stories() ?? [];
  const url = 'url' in conn ? conn.url : '';

  return (
    <main>
      <p data-testid="status" data-status={conn.status} data-tab-id={tabId ?? ''} data-url={url}>
        {conn.status}
      </p>
      {conn.status === 'needs-reload' && (
        <button type="button" data-testid="reload" onClick={() => connection.current?.reload()}>
          Reload page
        </button>
      )}
      <ul data-testid="stories">
        {stories.map((story) => (
          <li
            key={story.id}
            data-testid="story"
            data-story-id={story.id}
            data-kind={story.kind}
            data-open={String(story.open)}
            data-has-error={String(story.hasError)}
            data-step-kinds={story.steps.map((s) => s.kind).join(' ')}
          >
            <span data-testid="story-title">{title(story)}</span>{' '}
            <span data-testid="story-steps">
              {story.steps.length} {story.steps.length === 1 ? 'step' : 'steps'}
            </span>
          </li>
        ))}
      </ul>
    </main>
  );
}
