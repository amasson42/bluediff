// The smallest useful adapter, for the pretend forge of this folder. Copy it to src/forge/ to start a new one.

import type { Adapter, ChangedFile } from '../../src/forge/adapter';
import { download, notFound } from '../../src/forge/download';

export function example(): Adapter | undefined {
  // 1. Is this a page of this forge that shows a diff? If not, answer `undefined`: the script then does nothing.
  const { commit, parent } = document.body.dataset;
  if (!commit) return undefined;

  return {
    // 2. How does a small button look here?
    buttonClass: 'small-button',

    // 3. Which files does the page show? This runs again each time the page changes, so it must be quick.
    files() {
      const out: ChangedFile[] = [];
      for (const box of document.querySelectorAll<HTMLElement>('.change')) {
        const path = box.dataset.file ?? '';
        const actions = box.querySelector<HTMLElement>('.tools');
        const body = box.querySelector<HTMLElement>('.content');
        if (actions && body && path.toLowerCase().endsWith('.uasset')) out.push({ box, actions, body, oldPath: path, newPath: path });
      }
      return out;
    },

    // 4. Download both versions. `download` answers `undefined` for a file that does not exist: here, one that was just added.
    async versions(file) {
      const [before, after] = await Promise.all([
        parent ? download(`raw/${parent}/${file.oldPath}`) : undefined,
        download(`raw/${commit}/${file.newPath}`),
      ]);
      if (!before && !after) throw notFound();
      return { before, after };
    },
  };
}
