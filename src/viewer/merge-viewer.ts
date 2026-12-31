// The view of a conflict: what each side changed since the version they both come from.

import { pinName, sameValue, type LinkDiff, type State } from '../diff/diff';
import { conflictsOf, type Conflict, type MergeChange, type MergeDiff, type MergeGraph, type MergeNode, type MergeRow, type MergeTable, type MergeTree, type Who } from '../diff/merge';
import { drawCurves } from './curves';
import { el } from './dom';
import { WHO } from './draw';
import { graphName } from '../diff/summary';
import { places } from './find';
import { cut } from './layout';
import { drawPictures, type Pictures } from './picture';
import { closeWidget, colored, createShell, drawRows, drawTree, goToRow, goToWidget, heading, KINDS, line, remarks, shortPair, sign, table, WORDS, type ViewerOptions } from './shell';

type Target = Conflict['target'] | Pictures;
const ABSENT = 'This graph does not exist in this version.';
const REDO = 'Keep one version of the file, and redo the changes of the other in the Unreal editor.';

export function createMergeViewer(merge: MergeDiff, options: ViewerOptions = {}): HTMLElement {
  const { names, graphs, tree, tables } = merge;
  const conflicts = conflictsOf(merge);
  const words: Record<Who, string> = { ours: names.ours, theirs: names.theirs, both: 'both sides, no conflict', conflict: 'conflict' };
  const mark = (state: State, who: Who | undefined) => sign(state, who, who && words[who]);

  let current: Target | undefined;
  /** The node, or the item of a tree, that is selected. */
  let selected: string | undefined;
  const shell = createShell<Target>(options, notes(merge, conflicts.length), [['split', 'Three graphs'], ['single', 'Single graph']],
    (['ours', 'theirs', 'both', 'conflict'] as const).map((w) => [mark('changed', w), words[w]]), {
      mode: showGraph, node: showDetails, open, steps, goTo,
      place: () => ({ target: current, id: selected }),
      places: () => places<Target>(graphs, tree, tables),
    });
  const { host, canvas, main, details, lists, item } = shell;

  if (conflicts.length) {
    lists.append(el('h2', {}, `Conflicts (${conflicts.length})`), ...conflicts.map((c) => {
      const [ours, theirs] = say(c.change.ours, c.change.theirs);
      return line(mark('changed', 'conflict'), 'conflict', () => (open(c.target), goTo(c.id)), el('strong', {}, cut(c.name, 60)), ` ${c.change.label}: ${WHO.ours} ${ours} ${WHO.theirs} ${theirs}`);
    }));
  }
  const others = tables.map((t) => {
    const changed = t.rows.filter((r) => r.who);
    const count = changed.length + t.columns.filter((c) => c.state !== 'same').length;
    return item(t, t.title, String(t.rows.length), count ? 'changed' : 'same', count, whoOf(changed));
  });
  if (tree) {
    const changed = tree.items.filter((w) => w.who);
    others.unshift(item(tree, tree.title, String(tree.items.length), changed.length ? 'changed' : 'same', changed.length, whoOf(changed)));
  }
  const images = [merge.ours.image, merge.base?.image, merge.theirs.image];
  const pictures = images.some((i) => i) && { pictures: [`${WHO.ours} ${names.ours}`, 'Common ancestor', `${names.theirs} ${WHO.theirs}`].map((title, i) => ({ title, image: images[i] })) };
  if (pictures) others.unshift(item(pictures, images.find((i) => i)!.title, '', images.every((i) => i?.id === images[0]?.id) ? 'same' : 'changed', 0));
  shell.fill(graphs, (g) => item(g, graphName(g), KINDS[g.kind], g.state, countChanges(g), g.who), others, !!(merge.theirs.blueprint ?? merge.ours.blueprint));

  /** The nodes and items to look at, one after the other: conflicts first. A table or a picture is seen at once. */
  function steps(target: Target): (string | undefined)[] {
    if ('pictures' in target) return target.pictures.every((p) => p.image?.id === target.pictures[0]?.image?.id) ? [] : [undefined];
    if ('rows' in target) return target.rows.some((r) => r.who) ? [undefined] : [];
    const list: { id: string; state: State; who?: Who }[] = 'nodes' in target ? target.nodes : target.items;
    const changed = list.filter((x) => x.who && (x.who === 'conflict' || x.state !== 'moved'));
    const ids = [...changed.filter((x) => x.who === 'conflict'), ...changed.filter((x) => x.who !== 'conflict')].map((x) => x.id);
    return ids.length || !list.some((x) => x.who) ? ids : [undefined];
  }

  function open(target: Target) {
    current = target;
    selected = undefined;
    if ('nodes' in target) {
      shell.show(target, canvas.element, graphChanges(target), 'graph');
      showGraph();
    } else if ('items' in target) {
      const rows = target.items.map((w) => {
        const { name, class: type } = (w.after ?? w.before)!;
        return { ...w, name, type, about: w.who ? [w.who === 'conflict' ? '' : WORDS[w.state], words[w.who]].filter(Boolean).join(' · ') : '' };
      });
      shell.show(target, drawTree(target.title, rows, showWidget), treeChanges(target), 'tree');
    } else if ('pictures' in target) shell.show(target, drawPictures(target), [], 'table');
    else showTable(target);
  }

  function showGraph() {
    if (!current || !('nodes' in current)) return;
    const graph = current;
    details.hidden = true;
    selected = undefined;
    const rank = (n: MergeNode) => (n.who === 'conflict' ? 0 : n.state === 'moved' ? 2 : 1);
    const first = graph.nodes.filter((n) => n.who).sort((a, b) => rank(a) - rank(b) || (a.after ?? a.before)!.x - (b.after ?? b.before)!.x)[0]?.id;
    if (shell.mode === 'single') canvas.show(graph, [{ side: 'both', title: '' }], first);
    else {
      canvas.show(graph, [
        { side: 'after', title: `${WHO.ours} ${names.ours}`, own: graph.ours, missing: graph.ours ? undefined : ABSENT },
        { side: 'before', title: 'Common ancestor', missing: graph.before ? undefined : ABSENT },
        { side: 'after', title: `${names.theirs} ${WHO.theirs}`, own: graph.theirs, missing: graph.theirs ? undefined : ABSENT },
      ], first);
    }
  }

  function goTo(id: string | undefined) {
    if (id === undefined || !current) return;
    if ('nodes' in current) {
      // The details take some of the height: open them first, so that the node is centered in what is left.
      showDetails(id);
      canvas.select(id, true);
    } else if ('items' in current) selected === id || goToWidget(main, id);
    else if ('rows' in current) showTable(current, id);
  }

  function showTable(target: MergeTable, wanted?: string) {
    shell.show(target, drawTable(target, wanted), [], 'table');
    goToRow(main);
  }

  const inside = (node: MergeNode | undefined) => graphs.filter((g) => node?.inside.includes(g.key));
  main.addEventListener('dblclick', (e) => {
    const { node: id, time } = canvas.clicked ?? { time: -Infinity };
    if (!id || e.timeStamp - time > 1000 || !current || !('nodes' in current)) return;
    const [graph] = inside(current.nodes.find((n) => n.id === id));
    if (graph) open(graph);
  });

  /** What is not a conflict: those are in the list above. */
  const list = (name: string, lines: HTMLElement[]) => [el('h2', {}, `Other changes in ${name}`), ...(lines.length ? lines : [el('p', { className: 'quiet' }, 'None.')])];
  const changeLine = (name: string, c: MergeChange, go: () => void) => line(mark('changed', c.who), c.who, go, el('strong', {}, name), ` ${c.label}: ${say(c.base, c.who === 'theirs' ? c.theirs : c.ours).join(' → ')}`);

  function graphChanges(graph: MergeGraph): HTMLElement[] {
    const lines: HTMLElement[] = [];
    const moved: HTMLElement[] = [];
    for (const n of graph.nodes) {
      const title = cut(titleOf(n), 60);
      const go = () => goTo(n.id);
      if (n.who && (n.state === 'added' || n.state === 'removed') && n.who !== 'conflict') lines.push(line(mark(n.state, n.who), n.who, go, el('strong', {}, title), ` ${WORDS[n.state]}`));
      for (const c of n.merged) if (c.who !== 'conflict') lines.push(changeLine(title, c, go));
      if (n.insideChanged) lines.push(line(sign('changed'), 'inside', go, el('strong', {}, title), ' The graph inside changed'));
      if (n.state === 'moved') moved.push(line(mark('moved', n.who), n.who!, go, el('strong', {}, title), ' moved'));
    }
    for (const l of graph.links) if (l.who && l.who !== 'conflict') lines.push(line(mark(l.state, l.who), l.who, () => goTo(l.from.node), `Link ${l.state}: ${linkText(graph, l)}`));
    const above = graphs.find((g) => g.nodes.some((n) => n.inside.includes(graph.key)));
    const node = above?.nodes.find((n) => n.inside.includes(graph.key));
    const up = above && node ? [el('button', { type: 'button', className: 'up', onclick: () => (open(above), goTo(node.id)) }, `↑ ${above.name} · ${cut(titleOf(node), 40)}`)] : [];
    return [...up, ...list(graph.name, [...lines, ...moved])];
  }

  function treeChanges(target: MergeTree): HTMLElement[] {
    return list(`the ${target.title.toLowerCase()}`, target.items.flatMap((w) => {
      const { name } = (w.after ?? w.before)!;
      const go = () => goTo(w.id);
      const whole = w.who && w.who !== 'conflict' && !w.merged.length ? [line(mark(w.state, w.who), w.who, go, el('strong', {}, name), ` ${WORDS[w.state]}`)] : [];
      return [...whole, ...w.merged.filter((c) => c.who !== 'conflict').map((c) => changeLine(name, c, go))];
    }));
  }

  /** The changes of a node or a widget, with the value of each version. */
  const threeValues = (changes: MergeChange[]) => table(['', 'What', `${WHO.ours} ${names.ours}`, 'Common ancestor', `${names.theirs} ${WHO.theirs}`],
    changes.map((c) => el('tr', { className: `by-${c.who}` }, el('td', {}, mark('changed', c.who)), el('td', {}, c.label), ...[c.ours, c.base, c.theirs].map((v) => el('td', {}, ...(v === undefined ? ['—'] : colored(v || 'empty')))))));

  function showWidget(id: string | undefined) {
    const w = tree?.items.find((x) => x.id === id);
    selected = w?.id;
    shell.showPosition();
    details.hidden = !w;
    if (!w) return;
    const now = (w.after ?? w.before)!;
    details.replaceChildren(heading(mark(w.state, w.who), now.name, () => closeWidget(main)), el('p', { className: 'quiet' }, about(now.class, w.state, w.who)), ...(w.merged.length ? [threeValues(w.merged)] : []));
    details.scrollTop = 0;
  }

  function showDetails(id: string | undefined) {
    const graph = current && 'nodes' in current ? current : undefined;
    const node = graph?.nodes.find((n) => n.id === id);
    details.hidden = !node;
    selected = node?.id;
    shell.showPosition();
    if (!graph || !node) return;
    const now = (node.after ?? node.before)!;
    const links = graph.links.filter((l) => l.who && l.who !== 'conflict' && (l.from.node === id || l.to.node === id));
    details.replaceChildren(
      heading(mark(node.state, node.who), now.title, () => (canvas.select(undefined), showDetails(undefined))),
      el('p', { className: 'quiet' }, about(now.class, node.state, node.who)),
      ...inside(node).map((g) => el('button', { type: 'button', className: 'open', onclick: () => open(g) }, mark(g.state, g.who), `Open ${cut(g.name, 40)}`)),
      ...(node.merged.length ? [threeValues(node.merged)] : []),
      ...(links.length ? [el('ul', {}, ...links.map((l) => el('li', {}, mark(l.state, l.who), ` Link ${l.state}: ${linkText(graph, l)}`)))] : []));
    details.scrollTop = 0;
  }

  const about = (type: string, state: State, who: Who | undefined) => [type, who ? (who === 'conflict' ? 'conflict' : `${WORDS[state]} · ${words[who]}`) : 'not changed'].join(' · ');

  /** One version of a cell, with the mark of its side. */
  function drawTable(t: MergeTable, wanted?: string): HTMLElement {
    const cell = ({ who, base, ours, theirs }: MergeTable['rows'][number]['cells'][number], row: MergeRow) => {
      const box = el('div', { className: 'cell' });
      const add = (side: 'ours' | 'theirs', text: string | undefined) => box.append(el('div', { className: `version by-${side}` }, el('span', {}, WHO[side]), el('span', {}, ...colored(text === undefined ? 'removed' : text || 'empty'))));
      if (who === 'conflict' || (row.who === 'conflict' && (ours === undefined || theirs === undefined) && sameValue(ours ?? theirs) !== sameValue(base))) add('ours', ours), add('theirs', theirs);
      else if (!who || row.state === 'added') box.append(...colored(theirs ?? ours ?? base ?? ''));
      else if (who === 'both' && ours !== theirs) add('ours', ours), add('theirs', theirs);
      else box.append(el('del', {}, ...colored(base || 'empty')), el('ins', {}, ...colored((who === 'theirs' ? theirs : ours) || 'empty')));
      return el('td', { className: who === 'conflict' ? 'by-conflict' : '' }, box);
    };
    const heads = t.columns.map((c) => el('th', { className: c.state }, c.state === 'same' ? '' : sign(c.state), c.name));
    return drawRows(t.title, heads, t.rows, (row) => el('tr', { className: row.who ? `by-${row.who}` : '' }, el('td', {}, mark(row.state, row.who)), ...row.cells.map((c) => cell(c, row))),
      drawCurves(t.title, [{ model: merge.base, title: 'Common ancestor', className: 'before' }, { model: merge.ours, title: `${WHO.ours} ${names.ours}`, className: 'by-ours' }, { model: merge.theirs, title: `${names.theirs} ${WHO.theirs}`, className: 'by-theirs' }]), wanted);
  }

  // Open where there is something to choose, or else to see.
  const pictureFirst = conflicts[0] && conflicts[0].target === tables[0] && pictures;
  const start = pictureFirst || conflicts[0]?.target || [graphs[0]?.who && graphs[0], tree?.items.some((w) => w.who) && tree, tables.find((t) => t.rows.some((r) => r.who)), graphs[0], tree, pictures, tables[0]].find((t) => !!t);
  if (start) open(start);
  return host;
}

const titleOf = (n: MergeNode) => (n.after ?? n.before)!.title;
const say = (a: string | undefined, b: string | undefined) => shortPair(a, b).map((text, i) => ((i ? b : a) === undefined ? 'none' : text));

/** The most important mark of a list. */
function whoOf(list: { who?: Who }[]): Who | undefined {
  const all = new Set(list.map((x) => x.who));
  return all.has('conflict') ? 'conflict' : all.size > 1 ? 'both' : [...all][0];
}

function countChanges(graph: MergeGraph): number {
  const nodes = graph.nodes.reduce((sum, n) => sum + (n.merged.length || (n.who && n.state !== 'changed' ? 1 : 0)), 0);
  return nodes + graph.links.filter((l) => l.who && l.who !== 'conflict').length;
}

function linkText(graph: MergeGraph, link: LinkDiff): string {
  const end = (e: LinkDiff['from']) => {
    const node = graph.nodes.find((n) => n.id === e.node);
    return [cut(node ? titleOf(node) : '?', 40), graph.kind === 'stateMachine' ? '' : pinName(e.pin)].filter(Boolean).join(' · ');
  };
  return `${end(link.from)} → ${end(link.to)}`;
}

function notes({ names, base, ours, theirs, changed }: MergeDiff, conflicts: number): string[] {
  const out = remarks(ours, base, theirs);
  for (const [name, model] of [[names.ours, ours], ['Common ancestor', base], [names.theirs, theirs]] as const) {
    if (model?.newerThanSupported) out.push(`${name}: saved by a newer engine than Bluediff knows. Some parts may be missing.`);
    out.push(...(model?.warnings ?? []).map((w) => `${name}: ${w}`));
  }
  if (!base) out.push('There is no file for the common ancestor, so every difference is a conflict.');
  if (conflicts) out.push(`${conflicts === 1 ? 'One conflict' : `${conflicts} conflicts`}. ${REDO}`);
  else if (changed.ours && changed.theirs) out.push(`Both sides changed this file, but not the same things. ${REDO}`);
  else if (changed.ours || changed.theirs) {
    const [one, other] = changed.ours ? [names.ours, names.theirs] : [names.theirs, names.ours];
    out.push(`All the changes that Bluediff shows are on one side: ${one}. The other side, ${other}, is like the common ancestor.`);
  } else out.push('No difference in what Bluediff shows. The changes are in parts that it does not read, such as a thumbnail or what the editor remembers.');
  return out;
}
