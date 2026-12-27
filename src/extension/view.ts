// The frame that reads and draws the files. It only gets two files and a theme, from the page it is in.

import { draw } from '../forge/open';
import type { ViewReply, ViewRequest } from './messages';

const listen = async ({ data, source, ports }: MessageEvent<ViewRequest>) => {
  const [port] = ports;
  if (source !== parent || !port) return;
  removeEventListener('message', listen);
  const file = (value: unknown) => (value instanceof Blob ? value : undefined);
  let reply: ViewReply = {};
  try {
    const theme = data.theme === 'dark' ? 'dark' : 'light';
    document.documentElement.style.colorScheme = theme;
    document.body.append(await draw({ before: file(data.before), after: file(data.after) }, theme, '100vh'));
  } catch (e) {
    reply = { error: e instanceof Error && e.message ? e.message : 'This file could not be shown.' };
  }
  port.postMessage(reply);
};
addEventListener('message', listen);
