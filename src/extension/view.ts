// The frame that reads and draws the files. It only gets files, names and a theme, from the page it is in.

import { about, draw } from '../forge/open';
import type { ViewReply, ViewRequest } from './messages';

const listen = async ({ data, source, ports }: MessageEvent<ViewRequest>) => {
  const [port] = ports;
  if (source !== parent || !port) return;
  removeEventListener('message', listen);
  let reply: ViewReply = {};
  try {
    if (data.about) reply = { about: await about(data.versions) };
    else {
      const theme = data.theme === 'dark' ? 'dark' : 'light';
      document.documentElement.style.colorScheme = theme;
      document.body.append(await draw(data.versions, theme, '100vh', data.link));
    }
  } catch (e) {
    reply = { error: e instanceof Error && e.message ? e.message : 'This file could not be shown.' };
  }
  port.postMessage(reply);
};
addEventListener('message', listen);
