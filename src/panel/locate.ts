// Source locations: a position in the code the browser ran → the original file and line, through the
// script's source map. Per docs/capture-proof.md, React 19 positions (handler location, request and
// error stacks) are positions in served modules (`original: false`, V8's 1-based line and column),
// so they go through the map; `original: true` positions are already source paths.
//
// The only network calls: the script at `url` (a file the page already loaded) and the source map it
// names. Results are cached per URL for the panel's lifetime, failures included.
import { FlattenMap, originalPositionFor, type TraceMap } from '@jridgewell/trace-mapping';

export interface Location { file: string; line: number }

const maps = new Map<string, Promise<TraceMap | null>>();
let resolvedOnce = false;

/** True once any lookup produced a location: the site's file names and lines are readable. */
export function anyResolved(): boolean {
  return resolvedOnce;
}

/** The last three segments of a file path or URL path: `src/components/ProductCard.tsx`. */
function shorten(path: string): string {
  let p = path;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(p)) p = new URL(p).pathname;
  } catch { /* not a URL: keep as is */ }
  p = p.replace(/[?#].*$/, '');
  const segments = p.split(/[\\/]/).filter((s) => s !== '' && s !== '.');
  return segments.slice(-3).join('/');
}

function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

async function fetchText(url: string): Promise<{ text: string; sourceMapHeader: string | null } | null> {
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) return null;
    return { text: await res.text(), sourceMapHeader: res.headers.get('sourcemap') ?? res.headers.get('x-sourcemap') };
  } catch {
    return null;
  }
}

/** The last `sourceMappingURL` comment in a script, or null. */
function mappingUrlOf(script: string): string | null {
  const re = /\/[/*][#@]\s*sourceMappingURL=([^\s'"*]+)/g;
  let found: string | null = null;
  for (let m = re.exec(script); m; m = re.exec(script)) found = m[1];
  return found;
}

function decodeDataUrl(url: string): string | null {
  const comma = url.indexOf(',');
  if (comma < 0) return null;
  const header = url.slice(0, comma);
  const payload = url.slice(comma + 1);
  try {
    if (/;base64$/i.test(header)) {
      const binary = atob(payload);
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    }
    return decodeURIComponent(payload);
  } catch {
    return null;
  }
}

async function loadMap(scriptUrl: string): Promise<TraceMap | null> {
  if (!isWebUrl(scriptUrl)) return null;
  const script = await fetchText(scriptUrl);
  if (!script) return null;
  const ref = mappingUrlOf(script.text) ?? script.sourceMapHeader;
  if (!ref) return null;
  let mapText: string | null;
  let mapUrl: string;
  if (ref.startsWith('data:')) {
    mapText = decodeDataUrl(ref);
    mapUrl = scriptUrl;
  } else {
    try { mapUrl = new URL(ref, scriptUrl).href; } catch { return null; }
    if (!isWebUrl(mapUrl)) return null;
    mapText = (await fetchText(mapUrl))?.text ?? null;
  }
  if (mapText === null) return null;
  try {
    // FlattenMap reads plain and sectioned (index) maps alike.
    return new FlattenMap(JSON.parse(mapText), mapUrl);
  } catch {
    return null;
  }
}

export async function locate(raw: { url: string; line: number; column: number; original?: boolean }): Promise<Location | null> {
  try {
    if (!raw || typeof raw.url !== 'string' || raw.url === '' || !(raw.line > 0)) return null;
    if (raw.original === true) {
      const file = shorten(raw.url);
      if (!file) return null;
      resolvedOnce = true;
      return { file, line: raw.line };
    }
    let pending = maps.get(raw.url);
    if (!pending) {
      pending = loadMap(raw.url).catch(() => null);
      maps.set(raw.url, pending);
    }
    const map = await pending;
    if (!map) return null;
    // V8 columns are 1-based; trace-mapping wants a 1-based line and a 0-based column.
    const position = originalPositionFor(map, { line: raw.line, column: Math.max(0, (raw.column || 1) - 1) });
    if (position.source === null || position.line === null) return null;
    const file = shorten(position.source);
    if (!file) return null;
    resolvedOnce = true;
    return { file, line: position.line };
  } catch {
    return null;
  }
}
