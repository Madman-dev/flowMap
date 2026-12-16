// One build script for every bundle the extension ships.
// Output: dist/{manifest.json, sidepanel.html, recorder.js, relay.js, background.js, panel.js, panel.css}
import { build } from 'esbuild';
import { cp, mkdir, rm, writeFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const exists = (p) => access(p).then(() => true, () => false);

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

const common = {
  bundle: true,
  format: 'iife',
  target: 'chrome116',
  platform: 'browser',
  legalComments: 'none',
  logLevel: 'warning',
};

// recorder.js, relay.js and background.js: single self-contained IIFE files, no imports at run time.
await Promise.all([
  build({ ...common, entryPoints: [join(root, 'src/recorder/index.ts')], outfile: join(dist, 'recorder.js') }),
  build({ ...common, entryPoints: [join(root, 'src/relay/content.ts')], outfile: join(dist, 'relay.js') }),
  build({ ...common, entryPoints: [join(root, 'src/background.ts')], outfile: join(dist, 'background.js') }),
]);

// Panel: React app from src/panel/main.tsx, one IIFE file (extension pages allow no remote code).
const panelEntry = join(root, 'src/panel/main.tsx');
if (await exists(panelEntry)) {
  await build({
    ...common,
    entryPoints: [panelEntry],
    outfile: join(dist, 'panel.js'),
    jsx: 'automatic',
    loader: { '.css': 'css' },
    define: { 'process.env.NODE_ENV': '"production"' },
    minifySyntax: true,
  });
} else {
  await writeFile(join(dist, 'panel.js'), '// Action Flow panel: not built yet.\n');
}
const panelCss = join(root, 'src/panel/panel.css');
if (!(await exists(join(dist, 'panel.css')))) {
  if (await exists(panelCss)) await cp(panelCss, join(dist, 'panel.css'));
  else await writeFile(join(dist, 'panel.css'), '/* Action Flow panel styles: not built yet. */\n');
}

await cp(join(root, 'extension/manifest.json'), join(dist, 'manifest.json'));
await cp(join(root, 'extension/sidepanel.html'), join(dist, 'sidepanel.html'));

console.log('built dist/');
