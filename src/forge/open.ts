// Loaded on the first click only.

import { diffModels } from '../diff/diff';
import { mergeModels } from '../diff/merge';
import { readBlueprint } from '../parser/read';
import { createMergeViewer } from '../viewer/merge-viewer';
import { createViewer } from '../viewer/viewer';
import type { Conflict, Versions } from './adapter';

/** Reads and draws the versions, in the style of a part of the page. */
export async function draw(versions: Versions | Conflict, theme: 'light' | 'dark', height: string): Promise<HTMLElement> {
  const read = (file: Blob | undefined) => file && readBlueprint(file);
  const { target, request, note } = 'target' in versions ? versions : ({} as Partial<Conflict>);
  const [before, after, other] = await Promise.all([read(versions.before), read(versions.after), read(target?.file)]);
  let viewer: HTMLElement;
  if (target && request && after && other) viewer = createMergeViewer(mergeModels(before, other, after, { ours: target.name, theirs: request }), { theme, note });
  else if (target && request) {
    // Only one side still has the file: what it changed is what would be lost.
    const [gone, kept] = other ? [request, target.name] : [target.name, request];
    viewer = createViewer(diffModels(before, other ?? after), { theme, note: `Conflict: "${gone}" deletes this file, and "${kept}" changes it. These are the changes that would be lost.` });
  } else viewer = createViewer(diffModels(before, after), { theme });
  viewer.style.setProperty('--bluediff-height', height);
  viewer.style.border = '0';
  viewer.style.borderRadius = '0';
  return viewer;
}
