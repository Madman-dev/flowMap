// Connects the panel to one tab's relay and keeps it connected.
//
// Which tab: the one in `?tabId=` when present (tests open the panel as an ordinary tab), otherwise
// the active tab of the panel's own window, followed across tab switches. Switching disconnects the
// old tab, which stops recording there.
//
// Staying connected: when the port drops (reload, navigation, another origin) or the tab starts
// loading while not connected, it reconnects, retrying every 200 ms for up to 5 s. With no `hello`
// by then the tab is `needs-reload` (a web page opened before the extension was installed) or
// `unsupported` (chrome://, the Web Store, …).
//
// Captured data only passes through: nothing is stored anywhere.
import { PORT_NAME, type PanelMessage, type RawEvent, type RelayMessage } from '../shared/events';

export type ConnState =
  // tabId: the tab being connected to, when known (a reconnect or a tab switch).
  | { status: 'connecting'; tabId?: number }
  | { status: 'recording'; tabId: number; url: string }
  | { status: 'paused'; tabId: number; url: string }
  | { status: 'needs-reload'; tabId: number }
  | { status: 'unsupported'; tabId: number };

const RETRY_MS = 200;
const GIVE_UP_MS = 5000;

function tabIdFromQuery(): number | null {
  try {
    const raw = new URLSearchParams(location.search).get('tabId');
    if (raw === null || !/^\d+$/.test(raw)) return null;
    return Number(raw);
  } catch {
    return null;
  }
}

export function createConnection(
  onChange: (s: ConnState) => void,
  onEvents: (tabId: number, e: RawEvent[]) => void,
): { setPaused(p: boolean): void; reload(): void; dispose(): void } {
  const fixedTabId = tabIdFromQuery();
  let disposed = false;
  let paused = false;
  let windowId: number | null = null;
  let tabId: number | null = null;
  let port: chrome.runtime.Port | null = null;
  let url: string | null = null;            // set once the current port said hello
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let giveUpTimer: ReturnType<typeof setTimeout> | undefined;

  function report(s: ConnState): void {
    if (!disposed) onChange(s);
  }

  function connectedState(id: number, u: string): ConnState {
    return paused ? { status: 'paused', tabId: id, url: u } : { status: 'recording', tabId: id, url: u };
  }

  function clearTimers(): void {
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    if (giveUpTimer !== undefined) clearTimeout(giveUpTimer);
    retryTimer = undefined;
    giveUpTimer = undefined;
  }

  function dropPort(): void {
    const p = port;
    port = null;
    url = null;
    if (p) {
      try { p.disconnect(); } catch { /* already gone */ }
    }
  }

  function send(p: chrome.runtime.Port, message: PanelMessage): void {
    try { p.postMessage(message); } catch { /* port closing */ }
  }

  /** Starts (or restarts) the up-to-5-s window of connection attempts. */
  function armGiveUp(): void {
    if (giveUpTimer !== undefined) clearTimeout(giveUpTimer);
    giveUpTimer = setTimeout(() => void giveUp(), GIVE_UP_MS);
  }

  /** A fresh connection to `id`, dropping any current one. */
  function startCycle(id: number): void {
    clearTimers();
    dropPort();
    tabId = id;
    report({ status: 'connecting', tabId: id });
    armGiveUp();
    attempt();
  }

  function attempt(): void {
    retryTimer = undefined;
    if (disposed || tabId === null) return;
    const id = tabId;
    let p: chrome.runtime.Port;
    try {
      p = chrome.tabs.connect(id, { name: PORT_NAME, frameId: 0 });
    } catch {
      scheduleRetry();
      return;
    }
    port = p;
    // Sent before the relay's hello, so a paused panel never lets the page record.
    if (paused) send(p, { type: 'pause', paused: true });
    p.onMessage.addListener((message: RelayMessage) => {
      if (port !== p || disposed || !message || typeof message !== 'object') return;
      if (message.type === 'hello') {
        url = typeof message.url === 'string' ? message.url : '';
        clearTimers();
        report(connectedState(id, url));
      } else if (message.type === 'events' && Array.isArray(message.events)) {
        if (url === null || paused) return;
        onEvents(id, message.events);
      }
    });
    p.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (port !== p) return;
      const wasConnected = url !== null;
      port = null;
      url = null;
      if (disposed) return;
      if (wasConnected) startCycle(id);   // the document went away: follow the tab to its next one
      else scheduleRetry();
    });
  }

  function scheduleRetry(): void {
    if (disposed || giveUpTimer === undefined) return;   // the attempt window is over
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    retryTimer = setTimeout(attempt, RETRY_MS);
  }

  async function giveUp(): Promise<void> {
    giveUpTimer = undefined;
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    retryTimer = undefined;
    if (disposed || tabId === null || url !== null) return;
    const id = tabId;
    dropPort();
    let tabUrl = '';
    try { tabUrl = (await chrome.tabs.get(id)).url ?? ''; } catch { /* tab gone */ }
    if (disposed || tabId !== id || url !== null || giveUpTimer !== undefined) return;
    report(/^https?:\/\//i.test(tabUrl) ? { status: 'needs-reload', tabId: id } : { status: 'unsupported', tabId: id });
  }

  const onUpdated = (id: number, change: { status?: string; url?: string }) => {
    if (disposed || id !== tabId) return;
    if (url !== null) {
      // Connected: a real document change drops the port (handled there); keep the address current.
      if (typeof change.url === 'string' && change.url !== url) {
        url = change.url;
        report(connectedState(id, url));
      }
      return;
    }
    if (change.status !== 'loading') return;
    // Not connected (still retrying, or given up): a new document may now have the relay.
    if (port !== null || retryTimer !== undefined) armGiveUp();   // keep the attempt in flight
    else startCycle(id);
  };

  const onActivated = (info: { tabId: number; windowId: number }) => {
    if (disposed || fixedTabId !== null || info.windowId !== windowId || info.tabId === tabId) return;
    startCycle(info.tabId);
  };

  chrome.tabs.onUpdated.addListener(onUpdated);
  chrome.tabs.onActivated.addListener(onActivated);
  report({ status: 'connecting' });

  if (fixedTabId !== null) {
    startCycle(fixedTabId);
  } else {
    void (async () => {
      try {
        const win = await chrome.windows.getCurrent();
        windowId = win.id ?? null;
        const [tab] = await chrome.tabs.query({ active: true, windowId: windowId ?? undefined });
        if (!disposed && tab?.id !== undefined && tabId === null) startCycle(tab.id);
      } catch { /* stays "connecting" until a tab is activated */ }
    })();
  }

  return {
    setPaused(p: boolean) {
      paused = p === true;
      if (port) send(port, { type: 'pause', paused });
      if (tabId !== null && url !== null) report(connectedState(tabId, url));
    },
    reload() {
      if (tabId === null) return;
      chrome.tabs.reload(tabId).catch(() => {});
    },
    dispose() {
      disposed = true;
      clearTimers();
      dropPort();
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onActivated.removeListener(onActivated);
    },
  };
}
