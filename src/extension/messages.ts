import type { Summary } from '../diff/summary';
import type { Conflict, DownloadError, Versions } from '../forge/adapter';
import type { ViewerLink } from '../forge/page';

// Between the page script and the background script, over a port: the address, then the file in parts.
// Messages are text in Chrome, so a file is sent in base64, and a part is only sent when the one before has arrived.
export type FetchPart = { part: string };
export type FetchReply = { found: boolean } | { error: string; code: DownloadError['code'] };

// From the page script to the viewer's frame.
/** With `about`, the frame draws nothing and only answers with what changed. */
export type ViewRequest = { versions: Versions | Conflict; theme: 'light' | 'dark'; link?: ViewerLink; about?: boolean };
export type ViewReply = { error?: string; about?: Summary };
/** The frame can ask the page script for other files of the repository before it replies. */
export type FilesRequest = { from: string; packages: string[] };
export type FilesReply = { files: (Blob | undefined)[] };
