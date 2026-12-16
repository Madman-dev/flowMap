// Source locations: a position in bundled code → original file and line, through the script's source map.
// fetch is stubbed; the bundles and maps are generated with esbuild, as a real build would make them.
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { transformSync } from 'esbuild';

const SOURCE = [
  '// widget',                       // 1
  'export function first() {',       // 2
  "  return 'first-marker';",        // 3
  '}',                               // 4
  'export function second() {',      // 5
  "  return 'second-marker';",       // 6
  '}',                               // 7
].join('\n');

type Routes = Record<string, string | (() => Response | Promise<Response>)>;
let fetchMock: ReturnType<typeof vi.fn>;
let mod: typeof import('../../src/panel/locate');

function stubFetch(routes: Routes) {
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const route = routes[url];
    if (route === undefined) return new Response('not found', { status: 404 });
    if (typeof route === 'function') return route();
    return new Response(route, { status: 200, headers: { 'content-type': 'application/javascript' } });
  });
  vi.stubGlobal('fetch', fetchMock);
}

/** 1-based V8 position of `marker` in `code`, the way a stack trace reports it. */
function v8Position(code: string, marker: string): { line: number; column: number } {
  const lines = code.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const col = lines[i].indexOf(marker);
    if (col >= 0) return { line: i + 1, column: col + 1 };
  }
  throw new Error(`marker ${marker} not in output`);
}

function separateMapBundle() {
  const out = transformSync(SOURCE, { loader: 'ts', minify: true, sourcemap: 'external', sourcefile: '../src/widget.ts', format: 'esm' });
  const code = `${out.code}//# sourceMappingURL=app.js.map\n`;
  return { code, map: out.map };
}

beforeEach(async () => {
  vi.resetModules();
  mod = await import('../../src/panel/locate');
});
afterEach(() => {
  vi.unstubAllGlobals();
});

test('resolves a bundled position to its original file and line', async () => {
  const { code, map } = separateMapBundle();
  stubFetch({ 'http://localhost:5173/assets/app.js': code, 'http://localhost:5173/assets/app.js.map': map });
  expect(mod.anyResolved()).toBe(false);
  // Minified: everything on one line, so the column decides which function it is.
  const second = v8Position(code, '"second-marker"');
  expect(second.line).toBe(1);
  expect(await mod.locate({ url: 'http://localhost:5173/assets/app.js', ...second, original: false })).toEqual({ file: 'src/widget.ts', line: 6 });
  const first = v8Position(code, '"first-marker"');
  expect(await mod.locate({ url: 'http://localhost:5173/assets/app.js', ...first })).toEqual({ file: 'src/widget.ts', line: 3 });
  expect(mod.anyResolved()).toBe(true);
});

test('resolves through an inline (data URL) source map, as the Vite dev server serves modules', async () => {
  const out = transformSync(SOURCE, { loader: 'ts', sourcemap: 'inline', sourcefile: 'widget.ts', format: 'esm' });
  const url = 'http://localhost:5173/src/widget.ts?t=1700000000000';
  stubFetch({ [url]: out.code });
  const pos = v8Position(out.code, 'second-marker');
  expect(await mod.locate({ url, ...pos, original: false })).toEqual({ file: 'src/widget.ts', line: 6 });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('original:true is returned without fetching', async () => {
  stubFetch({});
  expect(await mod.locate({ url: '/Users/dev/shop/src/components/ProductCard.tsx', line: 97, column: 5, original: true })).toEqual({
    file: 'src/components/ProductCard.tsx',
    line: 97,
  });
  expect(await mod.locate({ url: 'ProductCard.tsx', line: 3, column: 1, original: true })).toEqual({ file: 'ProductCard.tsx', line: 3 });
  expect(fetchMock).not.toHaveBeenCalled();
});

test('missing source map, fetch failure or malformed map → null', async () => {
  stubFetch({
    'http://localhost:5173/nomap.js': 'function a(){return 1}\n',
    'http://localhost:5173/broken.js': 'function a(){return 1}\n//# sourceMappingURL=broken.js.map\n',
    'http://localhost:5173/broken.js.map': '{ this is not json',
    'http://localhost:5173/badshape.js': 'function a(){return 1}\n//# sourceMappingURL=data:application/json;base64,' + btoa('{"version":3,"mappings":42}') + '\n',
    'http://localhost:5173/missing.js': 'function a(){return 1}\n//# sourceMappingURL=missing.js.map\n',
    'http://localhost:5173/throws.js': () => { throw new TypeError('Failed to fetch'); },
    'http://localhost:5173/error.js': () => new Response('nope', { status: 500 }),
  });
  for (const name of ['nomap', 'broken', 'badshape', 'missing', 'throws', 'error', 'unknown']) {
    expect(await mod.locate({ url: `http://localhost:5173/${name}.js`, line: 1, column: 1 }), name).toBe(null);
  }
  // Positions outside what the map covers, and URLs that are not web addresses.
  const { code, map } = separateMapBundle();
  stubFetch({ 'http://localhost:5173/assets/app.js': code, 'http://localhost:5173/assets/app.js.map': map });
  expect(await mod.locate({ url: 'http://localhost:5173/assets/app.js', line: 50, column: 1 })).toBe(null);
  expect(await mod.locate({ url: 'chrome-extension://abc/recorder.js', line: 1, column: 1 })).toBe(null);
  expect(await mod.locate({ url: '', line: 1, column: 1 })).toBe(null);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(mod.anyResolved()).toBe(false);
});

test('a second lookup in the same file does not fetch again', async () => {
  const { code, map } = separateMapBundle();
  stubFetch({ 'http://localhost:5173/assets/app.js': code, 'http://localhost:5173/assets/app.js.map': map });
  const url = 'http://localhost:5173/assets/app.js';
  const [a, b] = await Promise.all([
    mod.locate({ url, ...v8Position(code, '"first-marker"') }),
    mod.locate({ url, ...v8Position(code, '"second-marker"') }),
  ]);
  expect([a?.line, b?.line]).toEqual([3, 6]);
  expect(await mod.locate({ url, ...v8Position(code, '"first-marker"') })).toEqual({ file: 'src/widget.ts', line: 3 });
  expect(fetchMock).toHaveBeenCalledTimes(2); // the script once, the map once
  // A failed file is not fetched again either.
  await mod.locate({ url: 'http://localhost:5173/gone.js', line: 1, column: 1 });
  await mod.locate({ url: 'http://localhost:5173/gone.js', line: 2, column: 1 });
  expect(fetchMock).toHaveBeenCalledTimes(3);
});
