// The list of all changed assets of a page: what each of them is, and what changed in it. It opens over the page.
// Styles are set on the elements: the rules of a page can refuse a style sheet, also from an extension.

import type { Summary } from '../diff/summary';
import { queue } from '../parser/queue';
import { el } from '../viewer/dom';
import { isAsset, type Adapter, type FilePaths } from './adapter';
import { besides } from './beside';
import { linkTo, type Target } from './link';
import type { Viewer } from './page';
import { pageTheme } from './theme';

const MARKS: Record<Summary['state'] | 'failed', [string, string]> = {
  added: ['+', 'light-dark(#1a7f37, #3fb950)'], removed: ['−', 'light-dark(#cf222e, #f85149)'], changed: ['≠', 'light-dark(#9a6700, #d29922)'], same: ['', ''], failed: ['!', 'light-dark(#cf222e, #f85149)'],
};
const QUIET = 'color: light-dark(#59636e, #9198a1);';
const LINE = '1px solid light-dark(#d0d7de, #30363d)';
const BUTTON = `font: inherit; color: inherit; background: none; border: ${LINE}; border-radius: 6px; padding: 4px 12px; cursor: pointer; white-space: nowrap;`;
/** Files are downloaded and read a few at a time, so that the page and the forge stay quick. */
const AT_ONCE = 4;

interface List {
  /** The address it was made for: some pages go to another one without loading again. */
  page: string;
  host: HTMLElement;
  show(target?: Target): Promise<void>;
}
let list: List | undefined;

/** Opens the list, and the graph of `target` in it. */
export function showList(adapter: Adapter, viewer: Viewer, target?: Target): Promise<void> {
  const page = location.href.replace(/#.*/s, '');
  if (list?.page !== page) {
    list?.host.remove();
    list = createList(page, adapter, viewer);
  }
  return list.show(target);
}

function createList(page: string, adapter: Adapter, viewer: Viewer): List {
  const status = el('p', {});
  status.style.cssText = `margin: 0; flex: 1; ${QUIET}`;
  status.setAttribute('role', 'status');
  const title = el('h2', {}, 'Changed assets');
  title.style.cssText = 'margin: 0; font-size: 16px;';
  const close = el('button', { type: 'button', onclick: () => dialog.close() }, 'Close');
  close.style.cssText = BUTTON;
  const top = el('div', {}, title, status, close);
  top.style.cssText = `display: flex; gap: 12px; align-items: baseline; padding: 12px 16px; border-bottom: ${LINE};`;
  const rows = el('div', {});
  rows.style.cssText = 'overflow: auto; flex: 1;';
  const dialog: HTMLDialogElement = el('dialog', {}, top, rows);
  dialog.setAttribute('aria-label', 'Changed assets');
  dialog.style.cssText = 'box-sizing: border-box; width: min(1400px, 96vw); max-width: none; height: 94vh; max-height: none; padding: 0; border-radius: 8px; overflow: hidden; '
    + `border: ${LINE}; background: light-dark(#fff, #0d1117); color: light-dark(#1f2328, #e6edf3); font: 14px/1.5 system-ui, sans-serif; text-align: left;`;
  // `display` on the dialog itself would show it when it is closed.
  dialog.addEventListener('close', () => (dialog.style.display = 'none'));
  const host = el('div', { className: 'bluediff-list' });
  host.attachShadow({ mode: 'open' }).append(dialog);
  document.body.append(host);

  /** Said after the number of assets, which changes while they are read. */
  let missing = '';
  let count = () => {};
  let ready: Promise<Map<string, ReturnType<typeof createRow>>> | undefined;
  const load = async () => {
    status.textContent = 'Loading the list…';
    const found = (await adapter.all?.().catch(() => undefined)) ?? adapter.files();
    const files = found.filter((f) => isAsset(f.newPath));
    const inTurn = queue(AT_ONCE);
    let left = files.length;
    count = () => void (status.textContent = `${files.length} asset${files.length === 1 ? '' : 's'}${left ? `, ${left} still to read` : ''}${missing}`);
    count();
    return new Map(files.map((file) => {
      const row = createRow(file, page, adapter, viewer, () => dialog.close());
      rows.append(row.element);
      void inTurn(row.read).finally(() => (left--, count()));
      return [file.newPath, row];
    }));
  };

  return {
    page,
    host,
    async show(target) {
      dialog.style.colorScheme = pageTheme();
      dialog.style.display = 'flex';
      dialog.style.flexDirection = 'column';
      if (!dialog.open) dialog.showModal();
      const all = await (ready ??= load());
      for (const row of all.values()) row.update();
      const row = target && all.get(target.path);
      missing = target && !row ? `. The link is for ${target.path}, which is not in this list.` : '';
      count();
      if (row) await row.open(target);
    },
  };
}

function createRow(file: FilePaths, page: string, adapter: Adapter, viewer: Viewer, close: () => void) {
  const mark = el('span', {});
  mark.style.cssText = 'width: 16px; flex: none; font-weight: 700; text-align: center;';
  const name = el('strong', {}, file.newPath.split('/').at(-1)!);
  const kind = el('span', {});
  kind.style.cssText = `margin-left: 8px; ${QUIET}`;
  const path = el('div', {}, file.oldPath === file.newPath ? file.newPath : `${file.oldPath} → ${file.newPath}`);
  path.style.cssText = `font-size: 12px; ${QUIET}`;
  const what = el('span', {}, 'Waiting…');
  what.style.cssText = `flex: 1 1 50%; min-width: 0; overflow-wrap: anywhere; ${QUIET}`;
  const left = el('span', {}, name, kind, path);
  left.style.cssText = 'flex: 1 1 50%; min-width: 0; overflow-wrap: anywhere;';
  const button = el('button', { type: 'button', title: 'Show or hide the changes', onclick: () => (holder.isConnected ? hide() : open()) }, mark, left, what);
  button.style.cssText = 'display: flex; gap: 8px; flex: 1; min-width: 0; padding: 0; font: inherit; color: inherit; background: none; border: 0; text-align: left; cursor: pointer;';
  button.setAttribute('aria-expanded', 'false');
  const go = el('button', { type: 'button', title: 'Close the list and go to this file in the page' }, 'Go to file');
  go.style.cssText = `${BUTTON} align-self: center;`;
  go.onclick = () => {
    const shown = adapter.files().find((f) => f.newPath === file.newPath);
    if (!shown) return;
    close();
    shown.actions.scrollIntoView({ block: 'center' });
  };
  const line = el('div', {}, button, go);
  line.style.cssText = 'display: flex; gap: 12px; padding: 8px 16px;';
  const element = el('div', { className: 'asset' }, line);
  element.style.borderBottom = LINE;
  let holder = el('div', {});

  const setMark = (state: keyof typeof MARKS) => ([mark.textContent, mark.style.color] = MARKS[state]);
  const get = () => adapter.versions(file);

  /** The page can have loaded more files since the last time. */
  const update = () => (go.style.visibility = adapter.files().some((f) => f.newPath === file.newPath) ? '' : 'hidden');

  const read = async () => {
    what.textContent = 'Reading…';
    try {
      const about = await viewer.about(get);
      setMark(about.state);
      mark.title = about.state === 'same' ? '' : about.state;
      name.textContent = about.name;
      kind.textContent = about.kind;
      what.textContent = about.lines.join(' · ');
    } catch (e) {
      setMark('failed');
      what.textContent = e instanceof Error && e.message ? e.message : 'This file could not be read.';
    }
  };

  const hide = () => {
    holder.remove();
    button.setAttribute('aria-expanded', 'false');
  };
  const open = async (target?: Target) => {
    hide();
    const place = (holder = el('div', {}));
    place.style.borderTop = LINE;
    const message = el('p', {}, 'Loading the graph…');
    message.style.cssText = 'margin: 0; padding: 12px 40px;';
    message.setAttribute('role', 'status');
    place.append(message);
    element.append(place);
    button.setAttribute('aria-expanded', 'true');
    element.scrollIntoView({ block: 'start' });
    try {
      await viewer.open(get, place, { address: linkTo(page, { path: file.newPath }), target }, besides(adapter, file));
      message.remove();
      element.scrollIntoView({ block: 'start' });
    } catch (e) {
      message.textContent = e instanceof Error && e.message ? e.message : 'This file could not be shown.';
    }
  };
  return { element, read, open, update };
}
