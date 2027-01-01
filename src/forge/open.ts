// Loaded on the first click only.

import { diffModels } from '../diff/diff';
import { enumsOf, namesIn, nameValues, type EnumNames } from '../diff/enums';
import { mergeModels } from '../diff/merge';
import { summarize, type Summary } from '../diff/summary';
import type { Model } from '../model';
import { readBlueprint } from '../parser/read';
import { createMergeViewer } from '../viewer/merge-viewer';
import { createViewer } from '../viewer/viewer';
import type { Conflict, Versions } from './adapter';
import type { Lookup } from './beside';
import { linkTo, readLink } from './link';
import type { ViewerLink } from './page';

const read = (file: Blob | undefined) => file && readBlueprint(file);

export async function about(versions: Versions): Promise<Summary> {
  const [before, after] = await Promise.all([read(versions.before), read(versions.after)]);
  return summarize(diffModels(before, after));
}

/** How long the graph waits for the names of enumerations, which it can do without. */
const PATIENCE = 5000;

/** Gives the values of enumerations the names that people gave them, from the files of these enumerations. */
async function useNames(models: Model[], lookup: Lookup | undefined) {
  const packages = lookup ? enumsOf(models) : [];
  if (!packages.length) return;
  const all: Promise<EnumNames> = lookup!(models[0]!.package, packages).then(async (files) => {
    const names = await Promise.all(files.map(async (file) => (file ? readBlueprint(file).then(namesIn, () => undefined) : undefined)));
    return new Map(packages.flatMap((name, i) => (names[i] ? [[name, names[i]] as const] : [])));
  });
  const names = await Promise.race([all.catch(() => undefined), new Promise<undefined>((done) => setTimeout(done, PATIENCE))]);
  if (names?.size) nameValues(models, names);
}

/** Reads and draws the versions, in the style of a part of the page. `lookup` finds other files of the repository. */
export async function draw(versions: Versions | Conflict, theme: 'light' | 'dark', height: string, link?: ViewerLink, lookup?: Lookup): Promise<HTMLElement> {
  const { target, request, note } = 'target' in versions ? versions : ({} as Partial<Conflict>);
  const [before, after, other] = await Promise.all([read(versions.before), read(versions.after), read(target?.file)]);
  // The newest version first: it says where the file is.
  await useNames([after, other, before].filter((m) => m !== undefined), lookup);
  let viewer: HTMLElement;
  if (target && request && after && other) viewer = createMergeViewer(mergeModels(before, other, after, { ours: target.name, theirs: request }), { theme, note });
  else if (target && request) {
    // Only one side still has the file: what it changed is what would be lost.
    const [gone, kept] = other ? [request, target.name] : [target.name, request];
    viewer = createViewer(diffModels(before, other ?? after), { theme, note: `Conflict: "${gone}" deletes this file, and "${kept}" changes it. These are the changes that would be lost.` });
  } else {
    const path = link && readLink(link.address)?.path;
    viewer = createViewer(diffModels(before, after), { theme, target: link?.target, link: path ? (view, node) => linkTo(link.address, { path, view, node }) : undefined });
  }
  viewer.style.setProperty('--bluediff-height', height);
  viewer.style.border = '0';
  viewer.style.borderRadius = '0';
  return viewer;
}
