// Writes the lines to add to a forge's settings into dist/install.
// Their `?v=` is made from the script's content: browsers keep the script until it changes, then load the new one.

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const version = createHash('sha256').update(await readFile('dist/forge/bluediff.js')).digest('hex').slice(0, 8);
await mkdir('dist/install', { recursive: true });
for (const name of ['footer.tmpl', 'gitlab.rb']) {
  const lines = await readFile(`install/${name}`, 'utf8');
  if (!lines.includes('?v=dev"')) throw new Error(`install/${name} has no ?v=dev`);
  await writeFile(`dist/install/${name}`, lines.replace('?v=dev"', `?v=${version}"`));
}
