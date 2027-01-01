import type { Viewer } from './page';
import { VIEWER_HEIGHT } from './page';
import { pageTheme } from './theme';

/** Reads and draws in the page itself. The code for that loads on the first click. */
export const viewer: Viewer = {
  async open(get, place, link, lookup) {
    const { draw } = await import('./open');
    place.append(await draw(await get(), pageTheme(), VIEWER_HEIGHT, link, lookup));
  },
  async about(get) {
    const { about } = await import('./open');
    return about(await get());
  },
};
