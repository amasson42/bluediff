/** Everything that depends on a forge. Adding a forge means writing one of these. */
export interface Adapter {
  /** Classes that make a button look like the forge's own small buttons. */
  buttonClass: string;
  /** The changed files in the page. Called again when the page adds some. */
  files(): ChangedFile[];
  /** Downloads both versions. One is missing for an added or deleted file. `box` is missing for a file that the page has not loaded. */
  versions(file: FilePaths & Partial<ChangedFile>): Promise<Versions>;
  /** All changed files, also those that the page only loads later. `undefined` or nothing here: the page always has them all. Asked when somebody opens the list. */
  all?(): Promise<FilePaths[] | undefined>;
  /** Downloads another asset of the repository, as it is in the new version of `file`. Without it, the values of enumerations keep their internal names. */
  beside?(file: FilePaths & Partial<ChangedFile>, path: string): Promise<Blob | undefined>;
  /** The paths, in the target branch or in the pull request, that the forge says are in conflict. Asked once for each page with a changed file. */
  conflicts?(): Promise<Set<string>>;
  /** Downloads the three versions of a file in conflict. */
  conflict?(file: ChangedFile): Promise<Conflict>;
}

export interface FilePaths {
  oldPath: string;
  newPath: string;
}

export interface ChangedFile extends FilePaths {
  /** Element of the whole file, used as its identity. */
  box: HTMLElement;
  /** Where the button goes. */
  actions: HTMLElement;
  /** Where the viewer goes, in place of what is there. */
  body: HTMLElement;
}

/** Whether Bluediff can show this file: a map is an asset too. */
export const isAsset = (path = '') => /\.(uasset|umap)$/i.test(path);

export interface Versions {
  before?: Blob;
  after?: Blob;
}

/** `before` is the common ancestor, and `after` the version of the pull request. */
export interface Conflict extends Versions {
  /** The version of the target branch. It has no file when that branch deleted it. */
  target: { name: string; file?: Blob };
  /** What this forge calls a pull request. */
  request: string;
  note?: string;
}

/** Why a version cannot be shown. The message is for people. */
export class DownloadError extends Error {
  constructor(
    readonly code: 'signed_out' | 'not_found' | 'lfs_missing' | 'blocked' | 'failed',
    message: string,
  ) {
    super(message);
  }
}
