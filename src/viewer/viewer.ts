// The diff viewer. It lives in a shadow root, so the page's styles and its own do not mix.

import { pinName, sameValue, type Change, type GraphDiff, type LinkDiff, type ModelDiff, type NodeDiff, type State, type TableDiff } from '../diff/diff';
import { countChanges, countItems, countRows, graphName, isChanged } from '../diff/summary';
import type { TreeDiff, TreeItem } from '../diff/tree';
import type { Entry, Model } from '../model';
import { drawCurves } from './curves';
import { el } from './dom';
import { places } from './find';
import { cut } from './layout';
import { drawPictures, type Pictures } from './picture';
import { closeWidget, colored, createShell, drawRows, drawTree, goToRow, goToWidget, heading, KINDS, line, remarks, short, shortPair, sign, table, WORDS, type ViewerOptions } from './shell';

export type { ViewerOptions };

type Target = GraphDiff | TreeDiff | TableDiff | Pictures;

export function createViewer(diff: ModelDiff, options: ViewerOptions = {}): HTMLElement {
  let current: Target | undefined;
  /** The node, or the item of a tree, that is selected. */
  let selected: string | undefined;
  const [old, now] = [diff.before?.image, diff.after?.image];
  const pictures = (old || now) && { pictures: diff.single ? [{ title: '', image: now ?? old }] : [{ title: 'Before', image: old }, { title: 'After', image: now }] };
  const all: Target[] = [...diff.graphs, ...(diff.tree ? [diff.tree] : []), ...diff.tables, ...(pictures ? [pictures] : [])];
  const { target, link } = options;
  const wanted = target?.view === undefined ? undefined : all.find((t) => keyOf(t) === target.view);
  const lost = target?.view !== undefined && !wanted ? ['The link is for a part that is not in these versions of the file.'] : [];

  const shell = createShell<Target>(options, [...lost, ...notes(diff)], diff.single ? [] : [['split', 'Side by side'], ['single', 'Single graph']],
    diff.single ? [] : (['added', 'removed', 'changed', 'moved'] as const).map((s) => [sign(s), WORDS[s]]),
    {
      mode: showGraph, node: showDetails, open, goTo: select, steps, link: link && all.length ? () => link(keyOf(current ?? all[0]!), selected) : undefined,
      place: () => ({ target: current, id: selected }),
      places: () => places<Target>(diff.graphs, diff.tree, diff.tables),
    });
  const { host, canvas, main, details, item } = shell;

  const graphItem = (g: GraphDiff) => item(g, graphName(g), KINDS[g.kind], g.state, countChanges(g));
  const others = diff.tables.map((t) => {
    const count = countRows(t);
    return item(t, t.title, String(t.rows.length), count ? 'changed' : 'same', count);
  });
  if (diff.tree) {
    const count = countItems(diff.tree);
    others.unshift(item(diff.tree, diff.tree.title, String(diff.tree.items.length), count ? 'changed' : 'same', count));
  }
  const sameImage = diff.single || old?.id === now?.id;
  if (pictures) others.unshift(item(pictures, now?.title ?? old!.title, '', sameImage ? 'same' : 'changed', sameImage ? 0 : 1));
  shell.fill(diff.graphs, graphItem, others, !!(diff.after ?? diff.before)!.blueprint);

  /** The nodes and items to look at, one after the other. A table or a picture is seen at once. */
  function steps(target: Target): (string | undefined)[] {
    if (diff.single) return [];
    const whole = (changed: unknown) => (changed ? [undefined] : []);
    if ('pictures' in target) return whole(!sameImage);
    if ('rows' in target) return whole(countRows(target));
    const [list, changed]: [{ id: string; state: State }[], unknown] = 'nodes' in target ? [target.nodes, target.state !== 'same'] : [target.items, countItems(target)];
    const ids = list.filter((x) => x.state !== 'same' && x.state !== 'moved').map((x) => x.id);
    return ids.length ? ids : whole(changed);
  }

  function select(id: string) {
    if (!current || 'pictures' in current) return;
    if ('nodes' in current) goTo(id);
    else if ('items' in current) selected === id || goToWidget(main, id);
    else {
      shell.show(current, drawTable(current, diff, id), [], 'table');
      goToRow(main);
    }
  }

  function open(target: Target) {
    current = target;
    selected = undefined;
    if ('nodes' in target) {
      shell.show(target, canvas.element, changeList(target), 'graph');
      showGraph();
    } else if ('items' in target) {
      const rows = target.items.map((w) => {
        const { name, class: type } = (w.after ?? w.before)!;
        const count = w.changes.length;
        return { ...w, name, type, about: w.state === 'changed' ? `${count} change${count > 1 ? 's' : ''}` : WORDS[w.state] };
      });
      shell.show(target, drawTree(target.title, rows, (id) => showWidget(target.items.find((w) => w.id === id))), treeChanges(target), 'tree');
    } else if ('pictures' in target) shell.show(target, drawPictures(target), [], 'table');
    else shell.show(target, drawTable(target, diff), [], 'table');
  }

  function showGraph() {
    if (!current || !('nodes' in current)) return;
    const { before, after } = current;
    details.hidden = true;
    selected = undefined;
    const firstChange = [...current.nodes].filter((n) => n.state !== 'same')
      .sort((a, b) => Number(a.state === 'moved') - Number(b.state === 'moved') || (a.after ?? a.before)!.x - (b.after ?? b.before)!.x)[0]?.id;
    if (diff.single) canvas.show(current, [{ side: 'after', title: '' }]);
    else if (shell.mode === 'single') canvas.show(current, [{ side: 'both', title: '' }], firstChange);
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

  function treeChanges(tree: TreeDiff): HTMLElement[] {
    if (diff.single) return [];
    const lines: HTMLElement[] = [];
    for (const w of tree.items) {
      const { name } = (w.after ?? w.before)!;
      const go = () => goToWidget(main, w.id);
      if (w.state === 'added' || w.state === 'removed') lines.push(line(sign(w.state), w.state, go, name));
      else if (w.state === 'moved' && !w.changes.length) lines.push(line(sign('moved'), 'moved', go, name));
      for (const c of w.changes) lines.push(line(sign(w.state), w.state, go, el('strong', {}, name), ` ${describe(c)}`));
    }
    return [el('h2', {}, `Changes in the ${tree.title.toLowerCase()}`), ...(lines.length ? lines : [el('p', { className: 'quiet' }, `No change in the ${tree.title.toLowerCase()}.`)])];
  }

  function showWidget(w: TreeItem | undefined) {
    selected = w?.id;
    shell.showPosition();
    details.hidden = !w;
    if (!w) return;
    const now = (w.after ?? w.before)!;
    const place = now.place && `in a ${now.place}`;
    const parts: HTMLElement[] = [heading(sign(w.state), now.name, () => closeWidget(main)), el('p', { className: 'quiet' }, [now.class, place].filter(Boolean).join(' · '))];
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
      if (n.state === 'added' || n.state === 'removed') lines.push(line(sign(n.state), n.state, () => goTo(n.id), title));
      for (const c of n.changes) lines.push(line(sign('changed'), 'changed', () => goTo(n.id), el('strong', {}, title), ` ${describe(c)}`));
      if (n.insideChanged) lines.push(line(sign('changed'), 'changed', () => goTo(n.id), el('strong', {}, title), ' The graph inside changed'));
      if (n.state === 'moved') moved.push(line(sign('moved'), 'moved', () => goTo(n.id), title));
    }
    for (const l of graph.links) if (l.state !== 'same') lines.push(line(sign(l.state), l.state, () => goTo(l.from.node), `Link ${linkText(graph, l)}`));
    const all = [...lines, ...moved];
    return [...upButton(graph), el('h2', {}, `Changes in ${graph.name}`), ...(all.length ? all : [el('p', { className: 'quiet' }, 'No change in this graph.')])];
  }

  function showDetails(id: string | undefined) {
    const graph = current && 'nodes' in current ? current : undefined;
    const node = graph?.nodes.find((n) => n.id === id);
    details.hidden = !node;
    selected = node?.id;
    shell.showPosition();
    if (!graph || !node) return;
    const now = (node.after ?? node.before)!;
    const parts: HTMLElement[] = [heading(sign(node.state), now.title, () => (canvas.select(undefined), showDetails(undefined)))];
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
    const rows = node.pins.filter((p) => (p.after ?? p.before)!.type.category !== 'tree').map(({ state, before, after }) => {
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
  const start = [graph?.state !== 'same' && graph, tree?.items.some((w) => w.state !== 'same') && tree, !sameImage && pictures, diff.tables.find(countRows), graph, tree, pictures, diff.tables[0]].find((t) => !!t);
  if (wanted) {
    open(wanted);
    if (target?.node !== undefined && 'nodes' in wanted && wanted.nodes.some((n) => n.id === target.node)) goTo(target.node);
    // The tree has no height before it is in the page.
    if (target?.node !== undefined && 'items' in wanted) goToWidget(main, target.node), requestAnimationFrame(() => goToWidget(main, target.node!));
  } else if (start) open(start);
  return host;
}

/** What a link calls it. */
const keyOf = (target: Target) => ('key' in target ? target.key : 'title' in target ? target.title : 'Picture');

function notes(diff: ModelDiff): string[] {
  const out = remarks(diff.before, diff.after);
  for (const [name, model] of [['before', diff.before], ['after', diff.after]] as const) {
    if (!model) continue;
    const version = diff.single ? 'This file' : `The version ${name}`;
    if (model.newerThanSupported) out.push(`${version} was saved by a newer engine than Bluediff knows. Some parts may be missing.`);
    out.push(...model.warnings.map((w) => `${version}: ${w}`));
  }
  const empty = (model: Model | undefined) => !model || !(model.blueprint || model.graphs.length || model.widgets?.length || model.tables?.length);
  if (empty(diff.before) && empty(diff.after)) return [...out, 'This asset is empty.'];
  if (!diff.single && !isChanged(diff)) out.push('No difference in what Bluediff shows. The change is in a part that it does not read, such as a thumbnail or what the editor remembers.');
  return out;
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
  if (before === undefined) return `${label}: ${short(after ?? '')}`;
  if (after === undefined) return `${label}: ${short(before)}`;
  return `${label}: ${shortPair(before, after).join(' → ')}`;
}

/** Old and new value. The same value, or a value with only one version, is shown once. */
function values(before: string | undefined, after: string | undefined): HTMLElement[] {
  if (before === after || before === undefined || after === undefined) return [el('span', {}, ...colored(after ?? before ?? ''))];
  return [el('del', {}, ...colored(before || 'empty')), el('ins', {}, ...colored(after || 'empty'))];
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

/** `wanted` is a row to show, that a search found. */
function drawTable(t: TableDiff, { single, before: old, after: now }: ModelDiff, wanted?: string): HTMLElement {
  const cell = (row: State, column: State, before: string | undefined, after: string | undefined) => {
    const box = el('div', { className: 'cell' });
    // In a table whose columns changed, a cell can be new in a row that is not.
    const state = row === 'same' || row === 'changed' || row === 'moved' ? column : 'same';
    if ((row !== 'changed' && row !== 'moved') || state !== 'same' || sameValue(before) === sameValue(after)) box.append(...colored(after ?? before ?? ''));
    else {
      // Long lists of settings: only the lines that are different.
      const [b, a] = [(before ?? '').split('\n'), (after ?? '').split('\n')];
      const [old, now] = [b.filter((x) => !a.includes(x)).join('\n'), a.filter((x) => !b.includes(x)).join('\n')];
      // The same lines in another order: all of them.
      // "empty" is for a cell that has nothing at all, not for one that only lost some of its lines.
      if (old !== now && !now && after) box.append(values(old, now)[0]!);
      else if (old !== now && !old && before) box.append(values(old, now)[1]!);
      else box.append(...(old === now ? values(before, after) : values(old, now)));
    }
    return el('td', { className: state }, box);
  };
  const row = ({ state, cells }: TableDiff['rows'][number]) =>
    el('tr', { className: state }, el('td', {}, sign(state)), ...cells.map((c, i) => cell(state, t.columns[i]!.state, c.before, c.after)));
  const heads = t.columns.map((c) => el('th', { className: c.state }, c.state === 'same' ? '' : sign(c.state), c.name));

  const curves = drawCurves(t.title, single ? [{ model: now ?? old, title: '', className: 'same' }] : [{ model: old, title: 'Before', className: 'removed' }, { model: now, title: 'After', className: 'added' }]);
  return drawRows(t.title, heads, t.rows, row, curves, wanted);
}
