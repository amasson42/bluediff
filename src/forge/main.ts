// The script that a forge loads in all its pages. The viewer loads on the first click.

import { findAdapter } from './adapters';
import { start, VIEWER_HEIGHT } from './page';
import { pageTheme } from './theme';

try {
  start(findAdapter(), async (get, place) => {
    const { draw } = await import('./open');
    place.append(await draw(await get(), pageTheme(), VIEWER_HEIGHT));
  });
} catch (e) {
  console.error('Bluediff could not start:', e);
}
