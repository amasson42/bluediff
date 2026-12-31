// What the views of two and of three versions share: the frame with its lists, and small pieces to fill it.

import type { GraphDiff, State, Who } from '../diff/diff';
import type { Model } from '../model';
import { Canvas } from './canvas';
import { el } from './dom';
import { WHO } from './draw';
import { colorOf, cut, shortValue } from './layout';
import css from './viewer.css?inline';

export interface ViewerOptions {
  /** Follows the page's `color-scheme` by default. */
  theme?: 'light' | 'dark';
  /** Shown above the graphs. */
  note?: string;
  /** What to show first: a graph, a table or a tree, and a node in it. */
  target?: { view?: string; node?: string };
  /** Makes the address that opens a graph and a node. Without it, there is no button to copy it. */
  link?: (view: string, node?: string) => string;
}

const SIGNS: Record<State, string> = { added: '+', removed: '−', changed: '≠', moved: '↔', same: '' };
export const WORDS: Record<State, string> = { added: 'added', removed: 'removed', changed: 'changed', moved: 'moved', same: '' };
export const KINDS: Record<GraphDiff['kind'], string> = {
  event: 'events', function: 'function', macro: 'macro', interface: 'interface', delegate: 'dispatcher', collapsed: 'collapsed',
  animation: 'animation', stateMachine: 'state machine', state: 'state', transition: 'transition', material: 'material', behaviorTree: 'behavior tree', other: 'graph',
};
/** Rows that did not change are shown in parts: a table can have thousands. */
const ROWS = 200;


export function sign(state: State, who?: Who, word = WORDS[state]): HTMLElement {
  const element = el('span', { className: `sign ${state} ${who ? `by-${who}` : ''}` }, who ? WHO[who] : SIGNS[state]);
  if (word) element.title = word;
  return element;
}

/** Works in a page without HTTPS and in the extension's frame, where the newer way to copy does not. Must run in a click. */
function copy(text: string): boolean {
  let done = false;
  const fill = (e: ClipboardEvent) => {
    e.clipboardData?.setData('text/plain', text);
    e.preventDefault();
    e.stopImmediatePropagation();
    done = true;
  };
  addEventListener('copy', fill, { capture: true });
  document.execCommand('copy');
  removeEventListener('copy', fill, { capture: true });
  return done;
}

/** A real link, so that the browser's own menu can copy it too. `address` is asked when it is needed. */
function linkButton(address: () => string): HTMLElement {
  const text = 'Copy link';
  const link = el('a', { className: 'link-button', target: '_top', title: 'Copy the address of this graph, and of the node that is selected' }, text);
  const update = () => (link.href = address());
  update();
  for (const event of ['pointerenter', 'pointerdown', 'focus']) link.addEventListener(event, update);
  link.addEventListener('click', (e) => {
    update();
    // When the browser refuses, the link opens: its address is then the one of the page.
    if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || !copy(link.href)) return;
    e.preventDefault();
    link.textContent = 'Link copied';
    setTimeout(() => (link.textContent = text), 2000);
  });
  return link;
}

export function createShell<T extends object>(options: ViewerOptions, notes: string[], modeNames: [string, string][], legend: [HTMLElement, string][], on: { mode(): void; node(id: string | undefined): void; open(target: T): void; link?: () => string }) {
  const host = el('div', { className: 'bluediff' });
  if (options.theme) host.style.colorScheme = options.theme;
  const root = host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets = [sheet];

  const canvas = new Canvas(on.node);
  const main = el('div', { className: 'main' });
  const details = el('div', { className: 'details', hidden: true });
  const changes = el('div', { className: 'changes' });
  const lists = el('nav', { className: 'lists' });
  lists.setAttribute('aria-label', 'Content of the file');

  const modes = el('div', { className: 'group' }, ...modeNames.map(([value, text]) => {
    const button = el('button', { type: 'button', onclick: () => (setMode(value), on.mode()) }, text);
    button.dataset.mode = value;
    return button;
  }));
  const zoomButton = (text: string, label: string, action: () => void) => {
    const button = el('button', { type: 'button', title: label, onclick: action }, text);
    button.setAttribute('aria-label', label);
    return button;
  };
  const zoom = el('div', { className: 'group' },
    zoomButton('−', 'Zoom out', () => canvas.zoomBy(0.8)),
    zoomButton('+', 'Zoom in', () => canvas.zoomBy(1.25)),
    zoomButton('Fit', 'Show the whole graph', () => canvas.fit()));
  const legendLine = el('p', { className: 'legend' }, ...legend.map(([mark, text]) => el('span', {}, mark, text)));
  root.append(...[options.note, ...notes].filter((text) => !!text).map((text) => el('p', { className: 'note' }, text!)),
    el('div', { className: 'toolbar' }, modes, zoom, ...(on.link ? [linkButton(on.link)] : []), legendLine), el('div', { className: 'columns' }, el('div', { className: 'side' }, lists, changes), main));

  const shell = { host, canvas, main, details, lists, mode: modeNames[0]?.[0], item, fill, show };
  const setMode = (value: string | undefined) => {
    shell.mode = value;
    for (const button of modes.children) button.setAttribute('aria-pressed', String((button as HTMLElement).dataset.mode === value));
  };
  setMode(shell.mode);

  const items: { target: T; button: HTMLButtonElement }[] = [];
  /** A line of the list on the left, that opens a graph, a table or the widgets. */
  function item(target: T, name: string, about: string, state: State, count: number, who?: Who): HTMLButtonElement {
    const button = el('button', { type: 'button', className: `item ${state}`, onclick: () => on.open(target) },
      sign(state, who), el('span', { className: 'name' }, name), el('span', { className: 'about' }, count ? `${count} change${count > 1 ? 's' : ''}` : about));
    items.push({ target, button });
    return button;
  }

  /** The list on the left: graphs, then everything else. Those without a change are folded when others have one. */
  function fill<G extends { state: State }>(graphs: G[], graphItem: (graph: G) => HTMLElement, others: HTMLElement[], blueprint: boolean) {
    const changed = graphs.filter((g) => g.state !== 'same');
    const same = graphs.filter((g) => g.state === 'same');
    if (graphs.length || blueprint) lists.append(el('h2', {}, 'Graphs'), ...changed.map(graphItem));
    if (changed.length && same.length) lists.append(el('details', {}, el('summary', {}, `Not changed (${same.length})`), ...same.map(graphItem)));
    else lists.append(...same.map(graphItem));
    if (!graphs.length && blueprint) lists.append(el('p', { className: 'quiet' }, 'This Blueprint has no graph.'));
    if (others.length) lists.append(el('h2', {}, blueprint ? 'Blueprint' : 'Values'), ...others);
  }

  /** Puts something in the main part. Only graphs have a zoom. */
  function show(target: T, content: HTMLElement, list: HTMLElement[], kind: 'graph' | 'tree' | 'table') {
    const isGraph = kind === 'graph';
    for (const { target: t, button } of items) button.setAttribute('aria-current', String(t === target));
    details.hidden = true;
    changes.replaceChildren(...list);
    modes.hidden = !isGraph || !modeNames.length;
    zoom.hidden = !isGraph;
    legendLine.hidden = !isGraph || !legend.length;
    main.replaceChildren(content, ...(kind === 'table' ? [] : [details]));
  }
  return shell;
}

/** What the parser says about the versions. Most often the same for all: then once is enough. */
export const remarks = (...models: (Model | undefined)[]) => [...new Set(models.flatMap((m) => m?.notes ?? []))];

/** A line of the list of changes. */
export function line(mark: HTMLElement, state: string, action: () => void, ...text: (globalThis.Node | string)[]): HTMLElement {
  const button = el('button', { type: 'button', className: 'change', onclick: action }, mark, el('span', {}, ...text));
  button.dataset.state = state;
  return button;
}

export const heading = (mark: HTMLElement, text: string, onClose: () => void) =>
  el('div', { className: 'heading' }, mark, el('h2', {}, text), el('button', { type: 'button', className: 'close', onclick: onClose }, 'Close'));

/** A value in a line of text. */
export const short = (value: string | undefined) => cut(shortValue(value ?? ''), 40) || 'empty';

/** Two values in a line of text. Long ones often start in the same way: then from where they differ. */
export function shortPair(a: string | undefined, b: string | undefined): [string, string] {
  const [x, y] = [a ?? '', b ?? ''];
  let same = 0;
  while (same < x.length && x[same] === y[same]) same++;
  const start = Math.max(x.lastIndexOf(',', same - 1), x.lastIndexOf('(', same - 1), x.lastIndexOf(' ', same - 1)) + 1;
  if (x === y || start < 20) return [short(a), short(b)];
  return [`…${cut(x.slice(start), 39)}`, `…${cut(y.slice(start), 39)}`];
}

/** A color gets a square in front of its numbers. */
export function colored(text: string): (HTMLElement | string)[] {
  const color = /^\(R=[^()]*, G=[^()]*, B=[^()]*\)$/.test(text) && colorOf(text, 'LinearColor');
  if (!color) return [text];
  const square = el('span', { className: 'swatch' });
  square.style.background = color.color;
  return [square, text];
}

export function table(titles: (string | HTMLElement)[], rows: HTMLElement[]): HTMLElement {
  return el('table', {}, el('thead', {}, el('tr', {}, ...titles.map((t) => (typeof t === 'string' ? el('th', {}, t) : t)))), el('tbody', {}, ...rows));
}

/** A whole table. Its changed rows must come first: they are always in the first part. */
export function drawRows<R extends { state: State }>(title: string, heads: HTMLElement[], rows: R[], draw: (row: R) => HTMLElement): HTMLElement {
  let shown = Math.max(ROWS, rows.filter((r) => r.state !== 'same').length);
  const content = table(['', ...heads], rows.slice(0, shown).map(draw));
  const out = el('div', { className: 'table' }, el('h2', {}, title), content);
  if (rows.length > shown) {
    const more = el('button', { type: 'button', className: 'more-rows' });
    const label = () => (more.textContent = `Show more rows (${rows.length - shown} left)`);
    more.onclick = () => {
      content.querySelector('tbody')!.append(...rows.slice(shown, (shown += 1000)).map(draw));
      if (shown >= rows.length) more.remove();
      else label();
    };
    label();
    out.append(more);
  }
  return out;
}

export interface TreeRow {
  id: string;
  state: State;
  who?: Who;
  depth: number;
  name: string;
  type: string;
  about: string;
}

export function drawTree(title: string, items: TreeRow[], onSelect: (id: string | undefined) => void): HTMLElement {
  const rows = items.map((w) => {
    const row = el('button', { type: 'button', className: `widget ${w.state} ${w.who ? `by-${w.who}` : ''}` }, sign(w.state, w.who), el('span', { className: 'name' }, w.name), el('span', { className: 'quiet' }, w.type === w.name ? '' : w.type), el('span', { className: 'about' }, w.about));
    row.style.paddingLeft = `${12 + w.depth * 20}px`;
    row.dataset.id = w.id;
    row.setAttribute('aria-pressed', 'false');
    row.onclick = () => {
      const selected = row.getAttribute('aria-pressed') === 'true';
      for (const other of rows) other.setAttribute('aria-pressed', String(other === row && !selected));
      onSelect(selected ? undefined : w.id);
    };
    return row;
  });
  return el('div', { className: 'tree' }, el('h2', {}, title), ...rows);
}

/** Selects a widget in the tree and brings it into view. */
export function goToWidget(main: HTMLElement, id: string) {
  const row = [...main.querySelectorAll<HTMLElement>('.widget')].find((r) => r.dataset.id === id);
  if (row?.getAttribute('aria-pressed') !== 'true') row?.click();
  row?.scrollIntoView({ block: 'nearest' });
}

export const closeWidget = (main: HTMLElement) => main.querySelector<HTMLElement>('.widget[aria-pressed=true]')?.click();
