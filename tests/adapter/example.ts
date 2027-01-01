// The smallest useful adapter, for the pretend forge of this folder. Copy it to src/forge/ to start a new one.

import { isAsset, type Adapter, type ChangedFile, type FilePaths } from '../../src/forge/adapter';
import { download, notFound } from '../../src/forge/download';

export function example(): Adapter | undefined {
  // 1. Is this a page of this forge that shows a diff? If not, answer `undefined`: the script then does nothing.
  const { commit, parent, target, conflicts } = document.body.dataset;
  if (!commit) return undefined;

  const versions = async (file: FilePaths) => {
    const [before, after] = await Promise.all([
      parent ? download(`raw/${parent}/${file.oldPath}`) : undefined,
      download(`raw/${commit}/${file.newPath}`),
    ]);
    if (!before && !after) throw notFound();
    return { before, after };
  };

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
        if (actions && body && isAsset(path)) out.push({ box, actions, body, oldPath: path, newPath: path });
      }
      return out;
    },

    // 4. Download both versions. `download` answers `undefined` for a file that does not exist: here, one that was just added.
    versions,

    // Can be left out: another asset of the same commit, for the names of enumerations.
    beside: (_file, path) => download(`raw/${commit}/${path}`),

    // 5. Can be left out: which files does the forge say are in conflict, and what is their version in the target branch?
    conflicts: async () => new Set(conflicts?.split(' ')),
    async conflict(file) {
      const [both, there] = await Promise.all([versions(file), download(`raw/${target}/${file.oldPath}`)]);
      return { ...both, target: { name: target!, file: there }, request: 'Pull request' };
    },
  };
}
