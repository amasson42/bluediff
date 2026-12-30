// Builds the VS Code extension into vscode/dist/extension. Needs the parser: see run.sh.

import { cp, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const here = fileURLToPath(new URL('.', import.meta.url));
const outDir = `${here}dist/extension`;
const shared = { root: here, configFile: false, publicDir: false, logLevel: 'warn' };

/** A webview only starts a worker from a blob, so the worker and the parser become a part of the script. */
const inlineWorker = {
  name: 'inline-worker',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/src/parser/read.ts')) return;
    const found = "new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })";
    if (!code.includes(found)) throw new Error('src/parser/read.ts starts its worker in another way: change vscode/build.mjs too.');
    return { code: `import InlineWorker from './worker.ts?worker&inline';\n${code.replace(found, 'new InlineWorker()')}`, map: null };
  },
};

await build({
  ...shared,
  plugins: [inlineWorker],
  worker: { format: 'es' },
  build: { outDir, emptyOutDir: true, assetsInlineLimit: () => true, cssTarget: ['chrome126'], rollupOptions: { input: `${here}src/view.ts`, output: { format: 'iife', entryFileNames: 'view.js' } } },
});
await build({
  ...shared,
  build: { ssr: true, target: 'node20', outDir, emptyOutDir: false, rollupOptions: { input: `${here}src/extension.ts`, external: ['vscode'], output: { format: 'cjs', entryFileNames: 'extension.js' } } },
});

const { version } = JSON.parse(await readFile(`${here}../package.json`, 'utf8'));
const { private: _, devDependencies: __, ...manifest } = JSON.parse(await readFile(`${here}package.json`, 'utf8'));
await writeFile(`${outDir}/package.json`, JSON.stringify({ ...manifest, version, icon: 'icon.png' }, null, 2));
await cp(`${here}../LICENSE`, `${outDir}/LICENSE`);
await cp(`${here}../extension/icons/128.png`, `${outDir}/icon.png`);
await cp(`${here}README.md`, `${outDir}/README.md`);
