// The diff viewer. It lives in a shadow root, so the page's styles and its own do not mix.

import { pinName, type Change, type GraphDiff, type LinkDiff, type ModelDiff, type NodeDiff, type State, type TableDiff } from '../diff/diff';
import { Canvas } from './canvas';
import { el } from './dom';
import { cut, shortValue } from './layout';
import css from './viewer.css?inline';

export interface ViewerOptions {
  /** Follows the page's `color-scheme` by default. */
  theme?: 'light' | 'dark';
}

const SIGNS: Record<State, string> = { added: '+', removed: '−', changed: '≠', moved: '↔', same: '' };
const WORDS: Record<State, string> = { added: 'added', removed: 'removed', changed: 'changed', moved: 'moved', same: '' };
const KINDS: Record<GraphDiff['kind'], string> = {
  event: 'events', function: 'function', macro: 'macro', interface: 'interface', delegate: 'dispatcher', collapsed: 'collapsed', other: 'graph',
};

type Mode = 'split' | 'single';

export function createViewer(diff: ModelDiff, options: ViewerOptions = {}): HTMLElement {
  const host = el('div', { className: 'bluediff' });
  if (options.theme) host.style.colorScheme = options.theme;
  const root = host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets = [sheet];

  let mode: Mode = 'split';
  let current: GraphDiff | TableDiff | undefined;

  const canvas = new Canvas((id) => showDetails(id));
  const main = el('div', { className: 'main' });
  const details = el('div', { className: 'details', hidden: true });
  const changes = el('div', { className: 'changes' });
  const lists = el('nav', { className: 'lists' });
  lists.setAttribute('aria-label', 'Content of the Blueprint');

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

  const items: { target: GraphDiff | TableDiff; button: HTMLButtonElement }[] = [];
  const item = (target: GraphDiff | TableDiff, name: string, about: string, state: State, count: number) => {
    const button = el('button', { type: 'button', className: `item ${state}`, onclick: () => open(target) },
      sign(state), el('span', { className: 'name' }, name), el('span', { className: 'about' }, count ? `${count} change${count > 1 ? 's' : ''}` : about));
    items.push({ target, button });
    return button;
  };
  const graphItem = (g: GraphDiff) => item(g, g.inside ? `${g.name} (in ${g.inside})` : g.name, KINDS[g.kind], g.state, countChanges(g));
  const changed = diff.graphs.filter((g) => g.state !== 'same');
  const same = diff.graphs.filter((g) => g.state === 'same');
  lists.append(el('h2', {}, 'Graphs'), ...changed.map(graphItem));
  if (changed.length && same.length) lists.append(el('details', {}, el('summary', {}, `Not changed (${same.length})`), ...same.map(graphItem)));
  else lists.append(...same.map(graphItem));
  if (!diff.graphs.length) lists.append(el('p', { className: 'quiet' }, 'This Blueprint has no graph.'));
  lists.append(el('h2', {}, 'Blueprint'), ...diff.tables.map((t) => {
    const count = t.rows.filter((r) => r.state !== 'same').length;
    return item(t, t.title, String(t.rows.length), count ? 'changed' : 'same', count);
  }));

  function open(target: GraphDiff | TableDiff) {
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

  function goTo(id: string) {
    // The details take some of the height: open them first, so that the node is centered in what is left.
    showDetails(id);
    canvas.select(id, true);
  }

  function changeList(graph: GraphDiff): HTMLElement[] {
    if (diff.single) return [];
    const line = (state: State, id: string, ...text: (Node | string)[]) => {
      const button = el('button', { type: 'button', className: 'change', onclick: () => goTo(id) }, sign(state), el('span', {}, ...text));
      button.dataset.state = state;
      return button;
    };
    const lines: HTMLElement[] = [];
    const moved: HTMLElement[] = [];
    for (const n of graph.nodes) {
      const title = cut(titleOf(n), 60);
      if (n.state === 'added' || n.state === 'removed') lines.push(line(n.state, n.id, title));
      for (const c of n.changes) lines.push(line('changed', n.id, el('strong', {}, title), ` ${describe(c)}`));
      if (n.state === 'moved') moved.push(line('moved', n.id, title));
    }
    for (const l of graph.links) if (l.state !== 'same') lines.push(line(l.state, l.from.node, `Link ${linkText(graph, l)}`));
    const all = [...lines, ...moved];
    return [el('h2', {}, `Changes in ${graph.name}`), ...(all.length ? all : [el('p', { className: 'quiet' }, 'No change in this graph.')])];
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
    const links = graph.links.filter((l) => l.state !== 'same' && (l.from.node === id || l.to.node === id));
    if (node.changes.length || links.length || node.moved) {
      parts.push(el('ul', {},
        ...node.changes.map((c) => el('li', {}, `${c.label}: `, ...values(c.before, c.after))),
        ...links.map((l) => el('li', {}, `Link ${l.state}: ${linkText(graph, l)}`)),
        ...(node.moved ? [el('li', {}, 'Moved or resized')] : [])));
    }
    const rows = node.pins.map(({ state, before, after }) => {
      const pin = (after ?? before)!;
      return el('tr', { className: state }, el('td', {}, sign(state)), el('td', {}, pinName(pin)), el('td', {}, pin.output ? 'out' : 'in'), el('td', {}, pin.type.display),
        el('td', {}, ...values(before?.default, after?.default)));
    });
    if (rows.length) parts.push(table(['', 'Pin', 'Side', 'Type', 'Default'], rows));
    const settings = now.properties.map((p) => el('tr', {}, el('td', {}, p.name), el('td', {}, p.value)));
    if (settings.length) parts.push(table(['Setting', 'Value'], settings));
    details.replaceChildren(...parts);
    details.scrollTop = 0;
  }

  const first = diff.graphs[0];
  const changedTable = diff.tables.find((t) => t.rows.some((r) => r.state !== 'same'));
  // Open where there is something to see.
  const start = (!first || first.state === 'same') && changedTable ? changedTable : (first ?? diff.tables[0]);
  if (start) open(start);
  return host;
}

export function countChanges(graph: GraphDiff): number {
  let count = graph.links.filter((l) => l.state !== 'same').length;
  for (const n of graph.nodes) count += n.state === 'same' ? 0 : n.state === 'changed' ? n.changes.length : 1;
  return count;
}

function notes(diff: ModelDiff): HTMLElement[] {
  const out: string[] = [];
  for (const [name, model] of [['before', diff.before], ['after', diff.after]] as const) {
    if (!model) continue;
    const version = diff.single ? 'This file' : `The version ${name}`;
    if (model.newerThanSupported) out.push(`${version} was saved by a newer engine than Bluediff knows. Some parts may be missing.`);
    out.push(...model.warnings.map((w) => `${version}: ${w}`));
  }
  const nothing = !diff.single && diff.graphs.every((g) => g.state === 'same') && diff.tables.every((t) => t.rows.every((r) => r.state === 'same'));
  if (nothing) out.push('No difference in the graphs, variables, components or class defaults. The change is in a part that Bluediff does not read, such as the layout of a widget.');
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
    return `${cut(node ? titleOf(node) : '?', 40)} · ${pinName(e.pin)}`;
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
  if (before === after || before === undefined || after === undefined) return [el('span', {}, after ?? before ?? '')];
  return [el('del', {}, before || 'empty'), el('ins', {}, after || 'empty')];
}

function table(titles: string[], rows: HTMLElement[]): HTMLElement {
  return el('table', {}, el('thead', {}, el('tr', {}, ...titles.map((t) => el('th', {}, t)))), el('tbody', {}, ...rows));
}

function drawTable(t: TableDiff): HTMLElement {
  const rows = t.rows.map(({ state, cells }) =>
    el('tr', { className: state }, el('td', {}, sign(state)), ...cells.map((c) => {
      if (state !== 'changed' || c.before === c.after) return el('td', {}, c.after ?? c.before ?? '');
      // Long lists of settings: only the lines that are different.
      const [b, a] = [(c.before ?? '').split('\n'), (c.after ?? '').split('\n')];
      return el('td', {}, ...values(b.filter((x) => !a.includes(x)).join('\n'), a.filter((x) => !b.includes(x)).join('\n')));
    })));
  return el('div', { className: 'table' }, el('h2', {}, t.title), table(['', ...t.columns], rows));
}
