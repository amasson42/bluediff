import type { Conflict, DownloadError, Versions } from '../forge/adapter';

// Between the page script and the background script, over a port: the address, then the file in parts.
// Messages are text in Chrome, so a file is sent in base64, and a part is only sent when the one before has arrived.
export type FetchPart = { part: string };
export type FetchReply = { found: boolean } | { error: string; code: DownloadError['code'] };

// From the page script to the viewer's frame.
export type ViewRequest = { versions: Versions | Conflict; theme: 'light' | 'dark' };
export type ViewReply = { error?: string };
