// Loaded on the first click only.

import { diffModels } from '../diff/diff';
import { readBlueprint } from '../parser/read';
import { createViewer } from '../viewer/viewer';
import type { Adapter, ChangedFile } from './adapter';

export async function open(adapter: Adapter, file: ChangedFile): Promise<HTMLElement> {
  const { before, after } = await adapter.versions(file);
  const [old, now] = await Promise.all([before && readBlueprint(before), after && readBlueprint(after)]);
  const viewer = createViewer(diffModels(old, now), { theme: pageTheme() });
  viewer.style.setProperty('--bluediff-height', 'min(720px, 85vh)');
  viewer.style.border = '0';
  viewer.style.borderRadius = '0';
  return viewer;
}

/** The forge has its own theme setting, which can differ from the system's. */
function pageTheme(): 'light' | 'dark' {
  const parts = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [];
  const [r = 255, g = 255, b = 255, a = 1] = parts;
  if (a === 0) return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  return 0.299 * r + 0.587 * g + 0.114 * b < 128 ? 'dark' : 'light';
}
