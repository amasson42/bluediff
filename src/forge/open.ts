// Loaded on the first click only.

import { diffModels } from '../diff/diff';
import { readBlueprint } from '../parser/read';
import { createViewer } from '../viewer/viewer';
import type { Versions } from './adapter';

/** Reads and draws both versions, in the style of a part of the page. */
export async function draw({ before, after }: Versions, theme: 'light' | 'dark', height: string): Promise<HTMLElement> {
  const [old, now] = await Promise.all([before && readBlueprint(before), after && readBlueprint(after)]);
  const viewer = createViewer(diffModels(old, now), { theme });
  viewer.style.setProperty('--bluediff-height', height);
  viewer.style.border = '0';
  viewer.style.borderRadius = '0';
  return viewer;
}
