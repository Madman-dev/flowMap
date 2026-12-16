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
