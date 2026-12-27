// Runs in the pages of the sites that the user chose. The page's own rules forbid workers from an extension,
// so files are read and drawn in a frame that belongs to the extension. This script finds and downloads them.

import { DownloadError } from '../forge/adapter';
import { findAdapter } from '../forge/adapters';
import { useFallback } from '../forge/download';
import { start, VIEWER_HEIGHT } from '../forge/page';
import { pageTheme } from '../forge/theme';
import type { FetchPart, FetchReply, ViewReply } from './messages';

/** Asks the background script for the file, with the permissions of the extension. */
useFallback((address) => {
  const port = chrome.runtime.connect({ name: 'download' });
  return new Promise<Blob | undefined>((resolve, reject) => {
    const parts: BlobPart[] = [];
    port.onMessage.addListener((message: FetchPart | FetchReply) => {
      if ('part' in message) {
        parts.push(Uint8Array.from(atob(message.part), (c) => c.charCodeAt(0)));
        port.postMessage('next');
      } else if ('error' in message) reject(new DownloadError(message.code, message.error));
      else resolve(message.found ? new Blob(parts) : undefined);
    });
    port.onDisconnect.addListener(() => reject(new DownloadError('failed', 'The extension stopped during the download. Try again.')));
    port.postMessage(address);
  }).finally(() => port.disconnect());
});

start(findAdapter(), async (adapter, file, place) => {
  const { before, after } = await adapter.versions(file);
  const address = chrome.runtime.getURL('view.html');
  const frame = document.createElement('iframe');
  frame.title = 'Blueprint graph';
  frame.className = 'bluediff-frame';
  // It needs its real width to place the graph, so it is not shown but takes its place.
  frame.style.cssText = `display: block; width: 100%; height: ${VIEWER_HEIGHT}; border: 0; visibility: hidden;`;
  const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  frame.src = address;
  place.append(frame);
  await loaded;
  const { port1, port2 } = new MessageChannel();
  const reply = new Promise<ViewReply>((resolve) => (port1.onmessage = ({ data }) => resolve(data)));
  frame.contentWindow!.postMessage({ before, after, theme: pageTheme() }, new URL(address).origin, [port2]);
  const { error } = await reply;
  if (error) throw new Error(error);
  frame.style.visibility = '';
});
