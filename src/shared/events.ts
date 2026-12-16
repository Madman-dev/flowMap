// Shared contract between the recorder (page), the relay (content script) and the panel.
// Used unchanged by every task: do not reshape.

export type Confidence = 'observed' | 'probable';
export interface Preview { summary: string; data: unknown }            // data is JSON-safe
export interface RawLocation { url: string; line: number; column: number; original: boolean }
// original=true: already a source file path. false: a position in bundled code, to be resolved by source map.
export interface Body {
  kind: 'none' | 'json' | 'text' | 'form' | 'skipped';
  text?: string; truncated?: boolean; size?: number;
  reason?: 'binary' | 'stream' | 'too-large' | 'unreadable';
}
export interface ReactTarget {
  component: string | null;            // nearest component above the element
  componentPath: string[];             // up to 3 nearest component names, nearest first
  handler: { prop: string; name: string | null } | null;   // prop e.g. 'onClick'
  location: RawLocation | null;
}
interface Base { id: number; t: number; actionId: number | null }      // t = epoch ms
export type RawEvent =
  | (Base & { type: 'page'; url: string; react: { version: string; dev: boolean } | null })
  | (Base & { type: 'action'; kind: 'click' | 'submit' | 'enter' | 'change'; label: string; tag: string; react: ReactTarget | null })
  | (Base & { type: 'request'; requestId: string; api: 'fetch' | 'xhr'; method: string; url: string; headers: Record<string, string>; body: Body; stack: string })
  | (Base & { type: 'response'; requestId: string; status: number; statusText: string; durationMs: number; headers: Record<string, string>; body: Body; failure: string | null })
  | (Base & { type: 'state'; component: string; componentPath: string[]; changes: { index: number; before: Preview; after: Preview }[] })
  | (Base & { type: 'redraw'; components: string[]; mounted: string[] })
  | (Base & { type: 'navigation'; from: string; to: string; via: 'pushState' | 'replaceState' | 'popstate' })
  | (Base & { type: 'error'; kind: 'uncaught' | 'rejection' | 'console'; message: string; stack: string | null });

// page ⇄ relay, via window.postMessage; accept only messages whose event.source === window
export type PageMessage = { __af: 'events'; events: RawEvent[] } | { __af: 'ready' };
export type ControlMessage = { __af: 'control'; recording: boolean };
// relay ⇄ panel, over chrome.tabs.connect(tabId, { name: PORT_NAME })
export const PORT_NAME = 'af-panel';
export type RelayMessage = { type: 'hello'; url: string } | { type: 'events'; events: RawEvent[] };
export type PanelMessage = { type: 'pause'; paused: boolean };
export const REC_FLAG = '__af_rec';   // sessionStorage key, value '1'
export const BODY_CAP = 102400;
