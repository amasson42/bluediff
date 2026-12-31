// Writes what addons.mozilla.org shows about the extension, for `web-ext sign --amo-metadata`.
// It takes the place of what is on the site at each version, so change the texts here.
//
//   node extension/store/firefox.mjs v1.2.3 <folder of the extension>

import { readFile } from 'node:fs/promises';

const [version, folder] = process.argv.slice(2);
const project = 'https://github.com/amasson42/bluediff';
const english = (text) => ({ 'en-US': text });
const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');

const { description, browser_specific_settings: { gecko } } = JSON.parse(await readFile(`${folder}/manifest.json`, 'utf8'));
if (gecko.id.endsWith('.invalid')) throw new Error(`The extension of ${version} still has a placeholder for its ID. Publish a newer version.`);

console.log(JSON.stringify({
  categories: { firefox: ['web-development'] },
  summary: english(description),
  description: english((await read('description.txt')).trim()),
  homepage: english(project),
  support_url: english(`${project}/issues`),
  version: {
    // Mozilla has no name for this license in its list.
    custom_license: { name: english('BSD Zero Clause License'), text: english(await read('../../LICENSE')) },
    release_notes: english(`${project}/releases/tag/${version}`),
    approval_notes: [
      `The source code is attached. It is also at ${project}/tree/${version}.`,
      `To build the same files, with Docker and nothing else: docker build --build-arg VERSION=${version} --target extension --output dist .`,
      'The result is in dist/extension/. The .wasm file is built from the Rust code in parser/, by the same command.',
      'The extension only adds buttons to pages of Gitea, Forgejo and GitLab. To test it, start an empty Gitea: docker run --rm -p 3000:3000 -e GITEA__security__INSTALL_LOCK=true gitea/gitea:28.5.0',
      'Then register at http://localhost:3000 and follow "See a graph" in examples/gitea/README.md of the source: it pushes two versions of a file. Click the icon of the extension, then "Turn on for localhost".',
      'The extension asks for access to a site only when the user turns it on for that site.',
    ].join('\n'),
  },
}, null, 2));
