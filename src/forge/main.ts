// The script that a forge loads in all its pages. The viewer loads on the first click.

import { findAdapter } from './adapters';
import { viewer } from './direct';
import { start } from './page';

try {
  start(findAdapter(), viewer);
} catch (e) {
  console.error('Bluediff could not start:', e);
}
