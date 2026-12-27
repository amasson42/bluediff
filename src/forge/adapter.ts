/** Everything that depends on a forge. Adding a forge means writing one of these. */
export interface Adapter {
  /** Classes that make a button look like the forge's own small buttons. */
  buttonClass: string;
  /** The changed files in the page. Called again when the page adds some. */
  files(): ChangedFile[];
  /** Downloads both versions. One is missing for an added or deleted file. */
  versions(file: ChangedFile): Promise<Versions>;
}

export interface ChangedFile {
  /** Element of the whole file, used as its identity. */
  box: HTMLElement;
  /** Where the button goes. */
  actions: HTMLElement;
  /** Where the viewer goes, in place of what is there. */
  body: HTMLElement;
  oldPath: string;
  newPath: string;
}

export interface Versions {
  before?: Blob;
  after?: Blob;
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
