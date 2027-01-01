// Finds other assets of the same repository, from their place in the Unreal project.

import type { Adapter, FilePaths } from './adapter';

/**
 * The content of other assets, such as "/Game/Data/E_Color". `from` is the package of the asset that names them.
 * `undefined` for those that are not found: nothing here may stop the graph.
 */
export type Lookup = (from: string, packages: string[]) => Promise<(Blob | undefined)[]>;

/** A file from a stranger must not start hundreds of downloads. */
const MAX = 30;

/** Downloads of this page: many assets use the same enumerations. */
const found = new Map<string, Promise<Blob | undefined>>();

export function besides(adapter: Adapter, file: FilePaths): Lookup | undefined {
  if (!adapter.beside) return undefined;
  return (from, packages) => Promise.all(packages.slice(0, MAX).map((name) => {
    const path = pathOf(name, from, file.newPath);
    if (!path) return undefined;
    const key = `${location.href.replace(/#.*/s, '')}\n${path}`;
    const result = found.get(key) ?? adapter.beside!(file, path).catch(() => undefined);
    found.set(key, result);
    return result;
  }));
}

/**
 * The path of an asset in the repository. "/Game" is the "Content" folder of a project: the file that we have shows where it is.
 * The same for the content of a plugin, which has another first part, but only from a file of the same plugin.
 */
export function pathOf(wanted: string, from: string, fromPath: string): string | undefined {
  const [, root, ...rest] = wanted.split('/');
  if (!root || !rest.length || rest.some((part) => !part || part === '.' || part === '..')) return undefined;
  const [, ownRoot, ...own] = from.split('/');
  const name = `${rest.join('/')}.uasset`;
  const path = fromPath.replace(/\.[^./]+$/, '');
  const tail = own.join('/');
  if (root === ownRoot && tail && (path === tail || path.endsWith(`/${tail}`))) return path.slice(0, path.length - tail.length) + name;
  // The file was moved without the editor, or is a copy.
  const content = root === 'Game' ? /^(?:.*?\/)?Content\//.exec(fromPath)?.[0] : undefined;
  return content === undefined ? undefined : content + name;
}
