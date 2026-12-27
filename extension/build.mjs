// Builds the browser extension into dist/extension. The same folder works in Chrome and Firefox.

import { cp, readFile, writeFile } from 'node:fs/promises';
import { build } from 'vite';
import { zip } from './zip.mjs';

const outDir = `${process.cwd()}/dist/extension`;
const shared = { configFile: false, publicDir: false, logLevel: 'warn' };
const cssTarget = ['chrome126', 'firefox128', 'safari17.5'];

await build({
  ...shared,
  root: 'src/extension',
  base: './',
  worker: { format: 'es' },
  build: { outDir, emptyOutDir: true, cssTarget, modulePreload: false, rollupOptions: { input: ['view', 'popup'].map((name) => `${process.cwd()}/src/extension/${name}.html`) } },
});
// These two must each be a single file, which is not a module.
for (const name of ['content', 'background']) {
  await build({
    ...shared,
    build: { outDir, emptyOutDir: false, rollupOptions: { input: `src/extension/${name}.ts`, output: { format: 'iife', entryFileNames: '[name].js' } } },
  });
}
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'));
await writeFile(`${outDir}/manifest.json`, JSON.stringify({ ...manifest, version }, null, 2));
for (const size of [48, 128]) await cp(`extension/icons/${size}.png`, `${outDir}/icons/${size}.png`);
await writeFile('dist/bluediff-extension.zip', await zip(outDir));
