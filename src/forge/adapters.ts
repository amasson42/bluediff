import type { Adapter } from './adapter';
import { gitea } from './gitea';
import { gitlab } from './gitlab';

/** Add new forges here. Each one answers `undefined` for a page that is not its own. */
export const findAdapter = (): Adapter | undefined => gitlab() ?? gitea();
