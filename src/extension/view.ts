// The frame that reads and draws the files. It only gets files, names and a theme, from the page it is in.

import { about, draw } from '../forge/open';
import type { Lookup } from '../forge/beside';
import type { FilesReply, FilesRequest, ViewReply, ViewRequest } from './messages';

const listen = async ({ data, source, ports }: MessageEvent<ViewRequest>) => {
  const [port] = ports;
  if (source !== parent || !port) return;
  removeEventListener('message', listen);
  const lookup: Lookup = (from, packages) => {
    const answer = new Promise<FilesReply>((resolve) => (port.onmessage = ({ data }) => resolve(data)));
    port.postMessage({ from, packages } satisfies FilesRequest);
    return answer.then(({ files }) => files);
  };
  let reply: ViewReply = {};
  try {
    if (data.about) reply = { about: await about(data.versions) };
    else {
      const theme = data.theme === 'dark' ? 'dark' : 'light';
      document.documentElement.style.colorScheme = theme;
      document.body.append(await draw(data.versions, theme, '100vh', data.link, lookup));
    }
  } catch (e) {
    reply = { error: e instanceof Error && e.message ? e.message : 'This file could not be shown.' };
  }
  port.postMessage(reply);
};
addEventListener('message', listen);
