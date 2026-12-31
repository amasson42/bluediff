// Loaded on the first click only.

import { diffModels } from '../diff/diff';
import { mergeModels } from '../diff/merge';
import { summarize, type Summary } from '../diff/summary';
import { readBlueprint } from '../parser/read';
import { createMergeViewer } from '../viewer/merge-viewer';
import { createViewer } from '../viewer/viewer';
import type { Conflict, Versions } from './adapter';
import { linkTo, readLink } from './link';
import type { ViewerLink } from './page';

const read = (file: Blob | undefined) => file && readBlueprint(file);

export async function about(versions: Versions): Promise<Summary> {
  const [before, after] = await Promise.all([read(versions.before), read(versions.after)]);
  return summarize(diffModels(before, after));
}

/** Reads and draws the versions, in the style of a part of the page. */
export async function draw(versions: Versions | Conflict, theme: 'light' | 'dark', height: string, link?: ViewerLink): Promise<HTMLElement> {
  const { target, request, note } = 'target' in versions ? versions : ({} as Partial<Conflict>);
  const [before, after, other] = await Promise.all([read(versions.before), read(versions.after), read(target?.file)]);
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
