// The diff viewer. It lives in a shadow root, so the page's styles and its own do not mix.

import { pinName, sameValue, type Change, type GraphDiff, type LinkDiff, type ModelDiff, type NodeDiff, type State, type TableDiff } from '../diff/diff';
import type { TreeDiff, TreeItem } from '../diff/tree';
import type { Entry } from '../model';
import { Canvas } from './canvas';
import { el } from './dom';
import { colorOf, cut, shortValue } from './layout';
import css from './viewer.css?inline';

export interface ViewerOptions {
  /** Follows the page's `color-scheme` by default. */
  theme?: 'light' | 'dark';
}

const SIGNS: Record<State, string> = { added: '+', removed: '−', changed: '≠', moved: '↔', same: '' };
const WORDS: Record<State, string> = { added: 'added', removed: 'removed', changed: 'changed', moved: 'moved', same: '' };
const KINDS: Record<GraphDiff['kind'], string> = {
  event: 'events', function: 'function', macro: 'macro', interface: 'interface', delegate: 'dispatcher', collapsed: 'collapsed',
  animation: 'animation', stateMachine: 'state machine', state: 'state', transition: 'transition', material: 'material', other: 'graph',
};
/** Rows that did not change are shown in parts: a table can have thousands. */
const ROWS = 200;

type Mode = 'split' | 'single';
type Target = GraphDiff | TreeDiff | TableDiff;

/** A nested graph is named after the node it is in: "Idle", or "Idle to Run" for a transition. */
function graphName(g: GraphDiff): string {
  if (!g.inside || g.inside === g.name) return g.name;
  return g.kind === 'transition' ? g.inside : `${g.name} (in ${g.inside})`;
}

export function createViewer(diff: ModelDiff, options: ViewerOptions = {}): HTMLElement {
  const host = el('div', { className: 'bluediff' });
  if (options.theme) host.style.colorScheme = options.theme;
  const root = host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets = [sheet];

  let mode: Mode = 'split';
  let current: Target | undefined;

  const canvas = new Canvas((id) => showDetails(id));
  const main = el('div', { className: 'main' });
  const details = el('div', { className: 'details', hidden: true });
  const changes = el('div', { className: 'changes' });
  const lists = el('nav', { className: 'lists' });
  lists.setAttribute('aria-label', 'Content of the file');

  const modeButton = (value: Mode, text: string) => {
    const button = el('button', { type: 'button', onclick: () => ((mode = value), showGraph()) }, text);
    button.dataset.mode = value;
    return button;
  };
  const modes = el('div', { className: 'group', hidden: diff.single }, modeButton('split', 'Side by side'), modeButton('single', 'Single graph'));
  const zoomButton = (text: string, label: string, action: () => void) => {
    const button = el('button', { type: 'button', title: label, onclick: action }, text);
    button.setAttribute('aria-label', label);
    return button;
  };
  const zoom = el('div', { className: 'group' },
    zoomButton('−', 'Zoom out', () => canvas.zoomBy(0.8)),
    zoomButton('+', 'Zoom in', () => canvas.zoomBy(1.25)),
    zoomButton('Fit', 'Show the whole graph', () => canvas.fit()));
  const legend = el('p', { className: 'legend', hidden: diff.single },
    ...(['added', 'removed', 'changed', 'moved'] as const).map((s) => el('span', {}, sign(s), WORDS[s])));
  const toolbar = el('div', { className: 'toolbar' }, modes, zoom, legend);

  root.append(...notes(diff), toolbar, el('div', { className: 'columns' }, el('div', { className: 'side' }, lists, changes), main));

  const items: { target: Target; button: HTMLButtonElement }[] = [];
  const item = (target: Target, name: string, about: string, state: State, count: number) => {
    const button = el('button', { type: 'button', className: `item ${state}`, onclick: () => open(target) },
      sign(state), el('span', { className: 'name' }, name), el('span', { className: 'about' }, count ? `${count} change${count > 1 ? 's' : ''}` : about));
    items.push({ target, button });
    return button;
  };
  const graphItem = (g: GraphDiff) => item(g, graphName(g), KINDS[g.kind], g.state, countChanges(g));
  const changed = diff.graphs.filter((g) => g.state !== 'same');
  const same = diff.graphs.filter((g) => g.state === 'same');
  const blueprint = !!(diff.after ?? diff.before)!.blueprint;
  if (diff.graphs.length || blueprint) lists.append(el('h2', {}, 'Graphs'), ...changed.map(graphItem));
  if (changed.length && same.length) lists.append(el('details', {}, el('summary', {}, `Not changed (${same.length})`), ...same.map(graphItem)));
  else lists.append(...same.map(graphItem));
  if (!diff.graphs.length && blueprint) lists.append(el('p', { className: 'quiet' }, 'This Blueprint has no graph.'));
  const others = diff.tables.map((t) => {
    const count = countRows(t);
    return item(t, t.title, String(t.rows.length), count ? 'changed' : 'same', count);
  });
  if (diff.tree) {
    const count = diff.tree.items.filter((w) => w.state !== 'same').length;
    others.unshift(item(diff.tree, diff.tree.title, String(diff.tree.items.length), count ? 'changed' : 'same', count));
  }
  if (others.length) lists.append(el('h2', {}, blueprint ? 'Blueprint' : 'Values'), ...others);

  function open(target: Target) {
    current = target;
    for (const { target: t, button } of items) button.setAttribute('aria-current', String(t === target));
    details.hidden = true;
    changes.replaceChildren();
    const isGraph = 'nodes' in target;
    modes.hidden = diff.single || !isGraph;
    zoom.hidden = legend.hidden = !isGraph;
    legend.hidden ||= diff.single;
    if (isGraph) {
      main.replaceChildren(canvas.element, details);
      changes.append(...changeList(target));
      showGraph();
    } else if ('items' in target) {
      main.replaceChildren(drawTree(target, showWidget), details);
      changes.append(...treeChanges(target));
    } else {
      main.replaceChildren(drawTable(target));
    }
  }

  function showGraph() {
    if (!current || !('nodes' in current)) return;
    for (const button of modes.children) button.setAttribute('aria-pressed', String((button as HTMLElement).dataset.mode === mode));
    const { before, after } = current;
    details.hidden = true;
    const firstChange = [...current.nodes].filter((n) => n.state !== 'same')
      .sort((a, b) => Number(a.state === 'moved') - Number(b.state === 'moved') || (a.after ?? a.before)!.x - (b.after ?? b.before)!.x)[0]?.id;
    if (diff.single) canvas.show(current, [{ side: 'after', title: '' }]);
    else if (mode === 'single') canvas.show(current, [{ side: 'both', title: '' }], firstChange);
    else {
      canvas.show(current, [
        { side: 'before', title: 'Before', missing: before ? undefined : 'This graph does not exist in this version.' },
        { side: 'after', title: 'After', missing: after ? undefined : 'This graph does not exist in this version.' },
      ], firstChange);
    }
  }

  const openKey = (key: string | undefined) => {
    const graph = diff.graphs.find((g) => g.key === key);
    if (graph) open(graph);
  };

  /** The graphs inside a node, changed ones first. */
  const graphsInside = (node: NodeDiff | undefined) => diff.graphs.filter((g) => node?.inside.includes(g.key));

  main.addEventListener('dblclick', (e) => {
    const { node, time } = canvas.clicked ?? { time: -Infinity };
    if (node && e.timeStamp - time < 1000) openInside(node);
  });

  function openInside(id: string) {
    const node = current && 'nodes' in current ? current.nodes.find((n) => n.id === id) : undefined;
    openKey(graphsInside(node)[0]?.key);
  }

  /** Goes back to the node that contains this graph. */
  function upButton(graph: GraphDiff): HTMLElement[] {
    const above = diff.graphs.find((g) => g.nodes.some((n) => n.inside.includes(graph.key)));
    const node = above?.nodes.find((n) => n.inside.includes(graph.key));
    if (!above || !node) return [];
    return [el('button', { type: 'button', className: 'up', onclick: () => (open(above), goTo(node.id)) }, `↑ ${above.name} · ${cut(titleOf(node), 40)}`)];
  }

  function goTo(id: string) {
    // The details take some of the height: open them first, so that the node is centered in what is left.
    showDetails(id);
    canvas.select(id, true);
  }

  const line = (state: State, action: () => void, ...text: (Node | string)[]) => {
    const button = el('button', { type: 'button', className: 'change', onclick: action }, sign(state), el('span', {}, ...text));
    button.dataset.state = state;
    return button;
  };

  function treeChanges(tree: TreeDiff): HTMLElement[] {
    if (diff.single) return [];
    const lines: HTMLElement[] = [];
    for (const w of tree.items) {
      const { name } = (w.after ?? w.before)!;
      const go = () => {
        const row = [...main.querySelectorAll<HTMLElement>('.widget')].find((r) => r.dataset.id === w.id);
        row?.click();
        row?.scrollIntoView({ block: 'nearest' });
      };
      if (w.state === 'added' || w.state === 'removed') lines.push(line(w.state, go, name));
      else if (w.state === 'moved' && !w.changes.length) lines.push(line('moved', go, name));
      for (const c of w.changes) lines.push(line(w.state, go, el('strong', {}, name), ` ${describe(c)}`));
    }
    return [el('h2', {}, 'Changes in the widgets'), ...(lines.length ? lines : [el('p', { className: 'quiet' }, 'No change in the widgets.')])];
  }

  function showWidget(w: TreeItem | undefined) {
    details.hidden = !w;
    if (!w) return;
    const now = (w.after ?? w.before)!;
    const close = el('button', { type: 'button', className: 'close', onclick: () => main.querySelector<HTMLElement>('.widget[aria-pressed=true]')?.click() }, 'Close');
    const place = now.place && `in a ${now.place}`;
    const parts: HTMLElement[] = [el('div', { className: 'heading' }, sign(w.state), el('h2', {}, now.name), close), el('p', { className: 'quiet' }, [now.class, place].filter(Boolean).join(' · '))];
    if (w.changes.length || w.moved) {
      parts.push(el('ul', {}, ...w.changes.map((c) => el('li', {}, `${c.label}: `, ...values(c.before, c.after))), ...(w.moved ? [el('li', {}, 'Moved')] : [])));
    }
    const slot = (entries: Entry[] | undefined) => entries?.map((e) => ({ ...e, name: `Slot.${e.name}` }));
    const settings = settingsTable(w.before && [...slot(w.before.slot)!, ...w.before.properties], w.after && [...slot(w.after.slot)!, ...w.after.properties], diff.single);
    details.replaceChildren(...parts, ...settings);
    details.scrollTop = 0;
  }

  function changeList(graph: GraphDiff): HTMLElement[] {
    if (diff.single) return upButton(graph);
    const lines: HTMLElement[] = [];
    const moved: HTMLElement[] = [];
    for (const n of graph.nodes) {
      const title = cut(titleOf(n), 60);
      if (n.state === 'added' || n.state === 'removed') lines.push(line(n.state, () => goTo(n.id), title));
      for (const c of n.changes) lines.push(line('changed', () => goTo(n.id), el('strong', {}, title), ` ${describe(c)}`));
      if (n.insideChanged) lines.push(line('changed', () => goTo(n.id), el('strong', {}, title), ' The graph inside changed'));
      if (n.state === 'moved') moved.push(line('moved', () => goTo(n.id), title));
    }
    for (const l of graph.links) if (l.state !== 'same') lines.push(line(l.state, () => goTo(l.from.node), `Link ${linkText(graph, l)}`));
    const all = [...lines, ...moved];
    return [...upButton(graph), el('h2', {}, `Changes in ${graph.name}`), ...(all.length ? all : [el('p', { className: 'quiet' }, 'No change in this graph.')])];
  }

  function showDetails(id: string | undefined) {
    const graph = current && 'nodes' in current ? current : undefined;
    const node = graph?.nodes.find((n) => n.id === id);
    details.hidden = !node;
    if (!graph || !node) return;
    const now = (node.after ?? node.before)!;
    const close = el('button', { type: 'button', className: 'close', onclick: () => (canvas.select(undefined), (details.hidden = true)) }, 'Close');
    const parts: HTMLElement[] = [el('div', { className: 'heading' }, sign(node.state), el('h2', {}, now.title), close)];
    parts.push(el('p', { className: 'quiet' }, [now.subtitle, now.class, now.enabledState].filter(Boolean).join(' · ')));
    if (now.comment && now.comment !== now.title) parts.push(el('p', {}, now.comment));
    parts.push(...graphsInside(node).map((g) => el('button', { type: 'button', className: 'open', onclick: () => open(g) }, sign(g.state), `Open ${cut(g.name, 40)}`)));
    const links = graph.links.filter((l) => l.state !== 'same' && (l.from.node === id || l.to.node === id));
    if (node.changes.length || links.length || node.moved) {
      parts.push(el('ul', {},
        ...node.changes.map((c) => el('li', {}, `${c.label}: `, ...values(c.before, c.after))),
        ...links.map((l) => el('li', {}, `Link ${l.state}: ${linkText(graph, l)}`)),
        ...(node.moved ? [el('li', {}, 'Moved or resized')] : [])));
    }
    const rows = node.pins.map(({ state, before, after }) => {
      const pin = (after ?? before)!;
      return el('tr', { className: state }, el('td', {}, sign(state)), el('td', {}, pinName(pin) || (pin.output ? 'Output' : 'Input')), el('td', {}, pin.output ? 'out' : 'in'), el('td', {}, pin.type.display),
        el('td', {}, ...values(before?.default, after?.default)));
    });
    if (rows.length) parts.push(table(['', 'Pin', 'Side', 'Type', 'Default'], rows));
    details.replaceChildren(...parts, ...settingsTable(node.before?.properties, node.after?.properties, diff.single));
    details.scrollTop = 0;
  }

  // Open where there is something to see.
  const [graph, tree] = [diff.graphs[0], diff.tree];
  const start = [graph?.state !== 'same' && graph, tree?.items.some((w) => w.state !== 'same') && tree, diff.tables.find(countRows), graph, tree, diff.tables[0]].find((t) => !!t);
  if (start) open(start);
  return host;
}

export function countChanges(graph: GraphDiff): number {
  let count = graph.links.filter((l) => l.state !== 'same').length;
  for (const n of graph.nodes) count += n.state === 'same' ? 0 : n.state === 'changed' ? n.changes.length : 1;
  return count;
}

const countRows = (t: TableDiff) => t.rows.filter((r) => r.state !== 'same').length + t.columns.filter((c) => c.state !== 'same').length;

function notes(diff: ModelDiff): HTMLElement[] {
  const out: string[] = [];
  for (const [name, model] of [['before', diff.before], ['after', diff.after]] as const) {
    if (!model) continue;
    const version = diff.single ? 'This file' : `The version ${name}`;
    if (model.newerThanSupported) out.push(`${version} was saved by a newer engine than Bluediff knows. Some parts may be missing.`);
    out.push(...model.warnings.map((w) => `${version}: ${w}`));
  }
  const nothing = !diff.single && diff.graphs.every((g) => g.state === 'same') && !diff.tables.some(countRows) && !diff.tree?.items.some((w) => w.state !== 'same');
  if (nothing) out.push('No difference in what Bluediff shows. The change is in a part that it does not read, such as a thumbnail or what the editor remembers.');
  return out.map((text) => el('p', { className: 'note' }, text));
}

function sign(state: State): HTMLElement {
  const element = el('span', { className: `sign ${state}` }, SIGNS[state]);
  if (WORDS[state]) element.title = WORDS[state];
  return element;
}

const titleOf = (n: NodeDiff) => (n.after ?? n.before)!.title;

function linkText(graph: GraphDiff, link: LinkDiff): string {
  const end = (e: LinkDiff['from']) => {
    const node = graph.nodes.find((n) => n.id === e.node);
    return [cut(node ? titleOf(node) : '?', 40), graph.kind === 'stateMachine' ? '' : pinName(e.pin)].filter(Boolean).join(' · ');
  };
  return `${end(link.from)} → ${end(link.to)}`;
}

function describe({ label, before, after }: Change): string {
  const short = (v: string) => cut(shortValue(v), 40) || 'empty';
  if (before === undefined) return `${label}: ${short(after ?? '')}`;
  if (after === undefined) return `${label}: ${short(before)}`;
  return `${label}: ${short(before)} → ${short(after)}`;
}

/** Old and new value. The same value, or a value with only one version, is shown once. */
function values(before: string | undefined, after: string | undefined): HTMLElement[] {
  if (before === after || before === undefined || after === undefined) return [el('span', {}, ...colored(after ?? before ?? ''))];
  return [el('del', {}, ...colored(before || 'empty')), el('ins', {}, ...colored(after || 'empty'))];
}

/** A color gets a square in front of its numbers. */
function colored(text: string): (HTMLElement | string)[] {
  const color = /^\(R=[^()]*, G=[^()]*, B=[^()]*\)$/.test(text) && colorOf(text, 'LinearColor');
  if (!color) return [text];
  const square = el('span', { className: 'swatch' });
  square.style.background = color.color;
  return [square, text];
}

/** Every setting of both versions, changed ones first. */
function settingsTable(before: Entry[] | undefined, after: Entry[] | undefined, single: boolean): HTMLElement[] {
  const [old, now] = [before, after].map((list) => new Map(list?.map((e) => [e.name, e.value])));
  const names = [...new Set([...now!.keys(), ...old!.keys()])];
  if (!names.length) return [];
  const rows = names.map((name) => {
    const [b, a] = [old!.get(name), now!.get(name)];
    const state = single || !before || !after || sameValue(b) === sameValue(a) ? 'same' : 'changed';
    return { state, row: el('tr', { className: state }, el('td', {}, name), el('td', {}, ...(state === 'same' ? values(undefined, a ?? b) : values(b ?? '', a ?? '')))) };
  });
  return [table(['Setting', 'Value'], [...rows.filter((r) => r.state !== 'same'), ...rows.filter((r) => r.state === 'same')].map((r) => r.row))];
}

function table(titles: (string | HTMLElement)[], rows: HTMLElement[]): HTMLElement {
  return el('table', {}, el('thead', {}, el('tr', {}, ...titles.map((t) => (typeof t === 'string' ? el('th', {}, t) : t)))), el('tbody', {}, ...rows));
}

function drawTable(t: TableDiff): HTMLElement {
  const cell = (row: State, column: State, before: string | undefined, after: string | undefined) => {
    const box = el('div', { className: 'cell' });
    // In a table whose columns changed, a cell can be new in a row that is not.
    const state = row === 'same' || row === 'changed' ? column : 'same';
    if (row !== 'changed' || state !== 'same' || sameValue(before) === sameValue(after)) box.append(...colored(after ?? before ?? ''));
    else {
      // Long lists of settings: only the lines that are different.
      const [b, a] = [(before ?? '').split('\n'), (after ?? '').split('\n')];
      box.append(...values(b.filter((x) => !a.includes(x)).join('\n'), a.filter((x) => !b.includes(x)).join('\n')));
    }
    return el('td', { className: state }, box);
  };
  const row = ({ state, cells }: TableDiff['rows'][number]) =>
    el('tr', { className: state }, el('td', {}, sign(state)), ...cells.map((c, i) => cell(state, t.columns[i]!.state, c.before, c.after)));
  const heads = t.columns.map((c) => el('th', { className: c.state }, c.state === 'same' ? '' : sign(c.state), c.name));

  // Changed rows come first, so they are always in the first part.
  let shown = Math.max(ROWS, t.rows.filter((r) => r.state !== 'same').length);
  const content = table(['', ...heads], t.rows.slice(0, shown).map(row));
  const out = el('div', { className: 'table' }, el('h2', {}, t.title), content);
  if (t.rows.length > shown) {
    const more = el('button', { type: 'button', className: 'more-rows' });
    const label = () => (more.textContent = `Show more rows (${t.rows.length - shown} left)`);
    more.onclick = () => {
      content.querySelector('tbody')!.append(...t.rows.slice(shown, (shown += 1000)).map(row));
      if (shown >= t.rows.length) more.remove();
      else label();
    };
    label();
    out.append(more);
  }
  return out;
}

function drawTree(tree: TreeDiff, onSelect: (item: TreeItem | undefined) => void): HTMLElement {
  const rows = tree.items.map((w) => {
    const { name, class: type } = (w.after ?? w.before)!;
    const count = w.changes.length;
    const about = w.state === 'changed' ? `${count} change${count > 1 ? 's' : ''}` : WORDS[w.state];
    const row = el('button', { type: 'button', className: `widget ${w.state}` }, sign(w.state), el('span', { className: 'name' }, name), el('span', { className: 'quiet' }, type === name ? '' : type), el('span', { className: 'about' }, about));
    row.style.paddingLeft = `${12 + w.depth * 20}px`;
    row.dataset.id = w.id;
    row.setAttribute('aria-pressed', 'false');
    row.onclick = () => {
      const selected = row.getAttribute('aria-pressed') === 'true';
      for (const other of rows) other.setAttribute('aria-pressed', String(other === row && !selected));
      onSelect(selected ? undefined : w);
    };
    return row;
  });
  return el('div', { className: 'tree' }, el('h2', {}, tree.title), ...rows);
}
