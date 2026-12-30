export type Side = 'before' | 'after';

/** What the extension sends to a webview. */
export interface Show {
  /** The version that this webview is for. */
  own: Uint8Array;
  /** The version in the other half of the diff. */
  other?: Uint8Array;
  /** The half that this webview is. Absent when the file is open alone. */
  side?: Side;
  /** Why a version could not be loaded. */
  error?: string;
}
