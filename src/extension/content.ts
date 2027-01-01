// Runs in the pages of the sites that the user chose. The page's own rules forbid workers from an extension,
// so files are read and drawn in a frame that belongs to the extension. This script finds and downloads them.

import { DownloadError } from '../forge/adapter';
import { findAdapter } from '../forge/adapters';
import { useFallback } from '../forge/download';
import { start, VIEWER_HEIGHT } from '../forge/page';
import { pageTheme } from '../forge/theme';
import type { Lookup } from '../forge/beside';
import type { FetchPart, FetchReply, FilesReply, FilesRequest, ViewReply, ViewRequest } from './messages';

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

/** Adds the frame to `place`, and gives it the files. */
async function ask(frame: HTMLIFrameElement, place: HTMLElement, request: Omit<ViewRequest, 'theme'>, lookup?: Lookup): Promise<ViewReply> {
  const address = chrome.runtime.getURL('view.html');
  const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  frame.src = address;
  place.append(frame);
  await loaded;
  const { port1, port2 } = new MessageChannel();
  const reply = new Promise<ViewReply>((resolve) => (port1.onmessage = async ({ data }: MessageEvent<ViewReply | FilesRequest>) => {
    if (!('packages' in data)) return resolve(data);
    port1.postMessage({ files: (await lookup?.(data.from, data.packages)) ?? [] } satisfies FilesReply);
  }));
  frame.contentWindow!.postMessage({ ...request, theme: pageTheme() }, new URL(address).origin, [port2]);
  const answer = await reply;
  if (answer.error) throw new Error(answer.error);
  return answer;
}

start(findAdapter(), {
  async open(get, place, link, lookup) {
    const versions = await get();
    const frame = document.createElement('iframe');
    frame.title = 'Blueprint graph';
    frame.className = 'bluediff-frame';
    // It needs its real width to place the graph, so it is not shown but takes its place.
    frame.style.cssText = `display: block; width: 100%; height: ${VIEWER_HEIGHT}; border: 0; visibility: hidden;`;
    await ask(frame, place, { versions, link }, lookup);
    frame.style.visibility = '';
  },
  async about(get) {
    const versions = await get();
    const frame = document.createElement('iframe');
    frame.style.display = 'none';
    try {
      return (await ask(frame, document.body, { versions, about: true })).about!;
    } finally {
      frame.remove();
    }
  },
});
