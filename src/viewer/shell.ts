// What the views of two and of three versions share: the frame with its lists, and small pieces to fill it.

import type { GraphDiff, State, Who } from '../diff/diff';
import type { Model } from '../model';
import { Canvas } from './canvas';
import { el } from './dom';
import { WHO } from './draw';
import { find, type places } from './find';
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
/** What a search shows at first. */
const HITS = 100;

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

export interface Events<T> {
  mode(): void;
  node(id: string | undefined): void;
  open(target: T): void;
  link?: () => string;
  /** What is open, and the node or item that is selected in it. */
  place(): { target?: T; id?: string };
  /** Selects a node, an item or a row of what is open. */
  goTo(id: string): void;
  /** The changes to go through in a graph or a tree. `[undefined]` when it is one place as a whole. */
  steps(target: T): (string | undefined)[];
  /** Everything that a search looks at. Asked at the first one. */
  places(): ReturnType<typeof places<T>>;
}

export function createShell<T extends object>(options: ViewerOptions, notes: string[], modeNames: [string, string][], legend: [HTMLElement, string][], on: Events<T>) {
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

  const position = el('span', { title: 'Place in all the changes of this file. Nodes that only moved do not count.' });
  position.setAttribute('role', 'status');
  const [previous, next] = [zoomButton('↑ Previous', 'Previous change', () => step(-1)), zoomButton('Next ↓', 'Next change', () => step(1))];
  const stepper = el('div', { className: 'group steps', hidden: true }, previous, next, position);

  const query = el('input', { type: 'search', className: 'find', placeholder: 'Find a node, a value…', spellcheck: false });
  query.setAttribute('aria-label', 'Find in this file');
  const hits = el('div', { className: 'hits', hidden: true });
  root.append(...[options.note, ...notes].filter((text) => !!text).map((text) => el('p', { className: 'note' }, text!)),
    el('div', { className: 'toolbar' }, stepper, modes, zoom, ...(on.link ? [linkButton(on.link)] : []), legendLine), el('div', { className: 'columns' }, el('div', { className: 'side' }, query, hits, lists, changes), main));

  const shell = { host, canvas, main, details, lists, mode: modeNames[0]?.[0], item, fill, show, showPosition };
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
    query.hidden = !items.length;
    order = [...lists.querySelectorAll('.item')].map((button) => items.find((i) => i.button === button)!.target);
    steps = order.flatMap((target, at) => on.steps(target).map((id) => ({ target, at, id })));
    stepper.hidden = steps.length < 2;
  }

  /** What the list on the left shows, from top to bottom, and the changes in it. */
  let order: T[] = [];
  let steps: { target: T; at: number; id?: string }[] = [];
  /** The number of the change that is shown. Between two of them, a number and a half. */
  function here(): number {
    const { target, id } = on.place();
    const exact = steps.findIndex((s) => s.target === target && s.id === id);
    if (exact >= 0) return exact;
    const at = target ? order.indexOf(target) : 0;
    const following = steps.findIndex((s) => s.at >= at);
    return (following < 0 ? steps.length : following) - 0.5;
  }
  function step(way: 1 | -1) {
    const to = steps[way > 0 ? Math.floor(here()) + 1 : Math.ceil(here()) - 1];
    if (!to) return;
    if (on.place().target !== to.target) on.open(to.target);
    if (to.id !== undefined) on.goTo(to.id);
    showPosition();
  }
  function showPosition() {
    const at = here();
    position.textContent = `${Number.isInteger(at) ? at + 1 : '–'} of ${steps.length}`;
    previous!.disabled = at <= 0;
    next!.disabled = at >= steps.length - 1;
  }

  let all: ReturnType<typeof on.places> | undefined;
  function search() {
    const text = query.value.trim();
    hits.hidden = !text;
    lists.hidden = changes.hidden = !!text;
    if (!text) return void hits.replaceChildren();
    const found = find((all ??= on.places()), text);
    const button = ({ target, id, name, where, text }: (typeof found)[number]) => {
      const hit = el('button', { type: 'button', className: 'change hit' }, el('span', {}, el('strong', {}, cut(name, 60)), ...(text ? [around(text, query.value)] : []), el('span', { className: 'where' }, `in ${where}`)));
      hit.onclick = () => {
        for (const other of hits.querySelectorAll('.hit')) other.setAttribute('aria-current', String(other === hit));
        // A second click on the same one must not close its details.
        if (on.place().target !== target) on.open(target);
        on.goTo(id);
        showPosition();
      };
      return hit;
    };
    const count = el('p', { className: 'quiet' }, found.length ? `${found.length} found` : 'Nothing found in this file.');
    count.setAttribute('role', 'status');
    hits.replaceChildren(count, ...found.slice(0, HITS).map(button));
    if (found.length > HITS) {
      const more = el('button', { type: 'button', className: 'up' }, `Show ${found.length - HITS} more`);
      more.onclick = () => more.replaceWith(...found.slice(HITS).map(button));
      hits.append(more);
    }
  }
  query.addEventListener('input', search);
  // Outside of the viewer, nobody can see that a text is being written: the page would take its letters for shortcuts.
  for (const event of ['keydown', 'keypress', 'keyup'] as const) query.addEventListener(event, (e) => {
    e.stopPropagation();
    if (event !== 'keydown') return;
    if (e.key === 'Escape' && query.value) (query.value = ''), search();
    else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      const list = [...hits.querySelectorAll<HTMLElement>('.hit')];
      const now = list.findIndex((h) => h.getAttribute('aria-current') === 'true');
      const hit = list[(now + (e.shiftKey ? list.length - 1 : 1) + (now < 0 && e.shiftKey ? 1 : 0)) % list.length];
      hit?.click();
      hit?.scrollIntoView({ block: 'nearest' });
    }
  });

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
    showPosition();
  }
  return shell;
}

/** The part of a text where something was found. The spaces may be different. */
function around(text: string, wanted: string): string {
  const pattern = [...wanted.replace(/[ _]+/g, '')].map((c) => c.replace(/[\\^$.*+?()[\]{}|/]/, '\\$&')).join('[ _]*');
  const at = Math.max(text.search(new RegExp(pattern, 'iu')), 0);
  const start = at < 40 ? 0 : at - 20;
  return `${start ? '…' : ''}${cut(text.slice(start).replaceAll('\n', ' '), 90)}`;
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

/** A whole table, with its curves. Its changed rows must come first: they are always in the first part, and so is the row that was looked for. */
export function drawRows<R extends { id: string; state: State }>(title: string, heads: HTMLElement[], rows: R[], drawRow: (row: R) => HTMLElement, curves: HTMLElement[], wanted?: string): HTMLElement {
  const draw = (row: R) => {
    const element = drawRow(row);
    element.classList.toggle('found', row.id === wanted);
    return element;
  };
  let shown = Math.max(ROWS, rows.filter((r) => r.state !== 'same').length, rows.findIndex((r) => r.id === wanted) + 1);
  const content = table(['', ...heads], rows.slice(0, shown).map(draw));
  const out = el('div', { className: 'table' }, el('h2', {}, title), ...curves, content);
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

export const goToRow = (main: HTMLElement) => main.querySelector('tr.found')?.scrollIntoView({ block: 'nearest' });

/** Selects a widget in the tree and brings it into view. */
export function goToWidget(main: HTMLElement, id: string) {
  const row = [...main.querySelectorAll<HTMLElement>('.widget')].find((r) => r.dataset.id === id);
  if (row?.getAttribute('aria-pressed') !== 'true') row?.click();
  row?.scrollIntoView({ block: 'nearest' });
}

export const closeWidget = (main: HTMLElement) => main.querySelector<HTMLElement>('.widget[aria-pressed=true]')?.click();
