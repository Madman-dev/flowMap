// Sensitive-value masking. Values under keys that look like secrets, and headers that always carry
// them, are wrapped as Masked; the interface shows them hidden until the user reveals one.

export interface Masked { __masked: true; value: string }

const SENSITIVE_KEY = /pass(word|wd|phrase)|^pass$|secret|token|api[-_]?key|authorization|cookie|session|credential/i;
const ALWAYS_MASKED_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'proxy-authorization', 'x-api-key']);

export function isSensitiveKey(key: string): boolean {
  return typeof key === 'string' && SENSITIVE_KEY.test(key);
}

function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    const json = JSON.stringify(value);
    if (typeof json === 'string') return json;
  } catch { /* circular or exotic: fall through */ }
  return String(value);
}

function masked(value: unknown): Masked {
  return { __masked: true, value: asText(value) };
}

export function maskHeaders(h: Record<string, string>): Record<string, string | Masked> {
  const out: Record<string, string | Masked> = {};
  if (!h || typeof h !== 'object') return out;
  for (const [name, value] of Object.entries(h)) {
    out[name] = ALWAYS_MASKED_HEADERS.has(name.toLowerCase()) || isSensitiveKey(name) ? masked(value) : value;
  }
  return out;
}

/** Returns a copy of `data` with every value under a sensitive key, at any depth, replaced by Masked. */
export function maskData(data: unknown): unknown {
  const seen = new WeakSet<object>();
  const walk = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value;
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    try {
      if (Array.isArray(value)) return value.map(walk);
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(value)) out[key] = isSensitiveKey(key) ? masked(inner) : walk(inner);
      return out;
    } finally {
      seen.delete(value);
    }
  };
  return walk(data);
}

// ---------------------------------------------------------------------------------------------
// Captured bodies → masked data for the interface.

/** Turns captured body text into data: JSON is parsed, form text (URL-encoded, or the recorder's
 *  JSON array of [key, value] pairs for FormData) becomes an object. Anything else stays text. */
export function bodyToData(kind: 'json' | 'text' | 'form', text: string): unknown {
  if (kind === 'text') return text;
  if (kind === 'json') {
    try { return JSON.parse(text); } catch { return text; }   // cut off at the size limit: show as text
  }
  let pairs: [string, unknown][] | null = null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed) && parsed.every((p) => Array.isArray(p) && p.length === 2 && typeof p[0] === 'string')) {
      pairs = parsed as [string, unknown][];
    }
  } catch { /* not JSON: URL-encoded text */ }
  if (!pairs) {
    try { pairs = [...new URLSearchParams(text)] as [string, unknown][]; } catch { return text; }
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of pairs) {
    if (!Object.prototype.hasOwnProperty.call(out, key)) out[key] = value;
    else out[key] = Array.isArray(out[key]) ? [...(out[key] as unknown[]), value] : [out[key], value];
  }
  return out;
}

/** The data of a captured body with every secret masked; undefined when no text was captured. */
export function maskBody(body: { kind: string; text?: string }): unknown {
  if (typeof body.text !== 'string') return undefined;
  if (body.kind !== 'json' && body.kind !== 'text' && body.kind !== 'form') return undefined;
  return maskData(bodyToData(body.kind, body.text));
}

const MASK_TEXT = '••••••';

function decodeKey(raw: string): string {
  try { return decodeURIComponent(raw.replace(/\+/g, ' ')); } catch { return raw; }
}

/** An address with the value of every secret-looking query parameter replaced by dots. Works on a
 *  whole address or on a path with a query; anything without a query is returned unchanged. */
export function maskUrl(url: string): string {
  const q = url.indexOf('?');
  if (q < 0) return url;
  const hashAt = url.indexOf('#', q);
  const query = url.slice(q + 1, hashAt < 0 ? undefined : hashAt);
  const rest = hashAt < 0 ? '' : url.slice(hashAt);
  const masked = query.split('&').map((pair) => {
    const eq = pair.indexOf('=');
    if (eq < 0) return pair;
    return isSensitiveKey(decodeKey(pair.slice(0, eq))) ? `${pair.slice(0, eq)}=${MASK_TEXT}` : pair;
  }).join('&');
  return `${url.slice(0, q)}?${masked}${rest}`;
}

/** The query values of an address as data, secrets wrapped as Masked; null when it has none. */
export function queryData(url: string): unknown {
  let params: URLSearchParams;
  try { params = new URL(url).searchParams; } catch { return null; }
  const out: Record<string, unknown> = {};
  let any = false;
  for (const [key, value] of params) {
    any = true;
    if (!Object.prototype.hasOwnProperty.call(out, key)) out[key] = value;
    else out[key] = Array.isArray(out[key]) ? [...(out[key] as unknown[]), value] : [out[key], value];
  }
  return any ? maskData(out) : null;
}
