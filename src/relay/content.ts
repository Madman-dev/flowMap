// Isolated-world content script: passes events from the page's recorder to the panel.
// Recording is on while at least one unpaused panel port is connected. The flag in
// sessionStorage lets the recorder start recording at once after a reload; the panel reconnects
// to the new document and confirms it.
import { PORT_NAME, REC_FLAG, type ControlMessage, type PageMessage, type PanelMessage, type RelayMessage } from '../shared/events';

interface Connection { port: chrome.runtime.Port; paused: boolean }

const connections = new Set<Connection>();
let announced: boolean | null = null;

function isActive(): boolean {
  for (const c of connections) if (!c.paused) return true;
  return false;
}

function update(): void {
  const active = isActive();
  try {
    if (active) sessionStorage.setItem(REC_FLAG, '1');
    else sessionStorage.removeItem(REC_FLAG);
  } catch { /* storage unavailable */ }
  if (active === announced) return;
  announced = active;
  const control: ControlMessage = { __af: 'control', recording: active };
  try { window.postMessage(control, '*'); } catch { /* ignore */ }
}

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const data = event.data as PageMessage | null;
  if (!data || typeof data !== 'object' || data.__af !== 'events' || !Array.isArray(data.events)) return;
  const message: RelayMessage = { type: 'events', events: data.events };
  for (const c of connections) {
    if (c.paused) continue;
    try { c.port.postMessage(message); } catch { /* port closing */ }
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT_NAME) return;
  const connection: Connection = { port, paused: false };
  connections.add(connection);
  port.onMessage.addListener((message: PanelMessage) => {
    if (message && message.type === 'pause') {
      connection.paused = message.paused === true;
      update();
    }
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    connections.delete(connection);
    update();
  });
  update();
  const hello: RelayMessage = { type: 'hello', url: location.href };
  try { port.postMessage(hello); } catch { /* ignore */ }
});
