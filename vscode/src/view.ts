// The page in the webview: it gets the files from the extension, reads them and draws them.

import { diffModels } from '../../src/diff/diff';
import { readBlueprint } from '../../src/parser/read';
import { Canvas } from '../../src/viewer/canvas';
import { el } from '../../src/viewer/dom';
import { createViewer } from '../../src/viewer/viewer';
import type { Show, Side } from './messages';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

let side: Side | undefined;
let last = 0;

// PROTOTYPE: the viewer draws both versions next to each other, and each half of a diff is to show one.
// This belongs in the options of the viewer.
const showAll = Canvas.prototype.show;
Canvas.prototype.show = function (graph, sides, firstChange) {
  const own = sides.filter((s) => s.side === side);
  showAll.call(this, graph, own.length ? own : sides, firstChange);
};

const theme = () => (document.body.matches('.vscode-light, .vscode-high-contrast-light') ? 'light' : 'dark');
const status = (text: string) => el('p', { className: 'status' }, text);
const reason = (e: unknown) => (e instanceof Error && e.message ? e.message : 'This file could not be shown.');
const read = (data: Uint8Array | undefined) => (data?.length ? readBlueprint(new Blob([data as Uint8Array<ArrayBuffer>])) : undefined);

async function show(data: Show) {
  const turn = ++last;
  const [own, other] = await Promise.allSettled([read(data.own), read(data.other)]);
  if (turn !== last) return;
  side = data.side;
  if (own.status === 'rejected' || !own.value) {
    document.body.replaceChildren(status(own.status === 'rejected' ? reason(own.reason) : (data.error ?? 'This file is empty.')));
    return;
  }
  const partner = other.status === 'fulfilled' ? other.value : undefined;
  const problem = other.status === 'rejected' ? reason(other.reason) : data.error;
  const diff = partner ? (side === 'before' ? diffModels(own.value, partner) : diffModels(partner, own.value)) : diffModels(undefined, own.value);
  const viewer = createViewer(diff, { theme: theme(), note: side && !partner ? `Changes are not marked, because the other version could not be read. ${problem ?? ''}` : undefined });
  viewer.style.setProperty('--bluediff-height', '100vh');
  viewer.style.border = '0';
  viewer.style.borderRadius = '0';
  document.body.replaceChildren(viewer);
}

addEventListener('message', ({ data }: MessageEvent<Show>) => {
  if (data?.own) void show(data);
});
new MutationObserver(() => {
  const viewer = document.querySelector<HTMLElement>('.bluediff');
  if (viewer && viewer.style.colorScheme !== theme()) viewer.style.colorScheme = theme();
}).observe(document.body, { attributes: true, attributeFilter: ['class'] });
acquireVsCodeApi().postMessage('ready');
