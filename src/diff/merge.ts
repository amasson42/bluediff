// Compares two versions with the one they both come from: what each side changed, and where they collide.
// Each side is compared with the common ancestor, by the same code as two versions, then the changes are sorted.

import type { Graph, Model, Node, Pin } from '../model';
import { diffModels, diffNode, graphKeys, linkNested, matchPins, pair, pairNodes, pinKey, pinName, sameValue } from './diff';
import type { Change, GraphDiff, LinkDiff, LinkEnd, ModelDiff, NodeDiff, PinDiff, RowDiff, State, TableDiff, Who } from './diff';
import { renumber } from './lists';
import { children, merge as mergeOrder, sameIds, type TreeDiff, type TreeItem } from './tree';

export type { Who };

/** What people call each side: a branch, "Pull request", or "Ours" and "Theirs". */
export interface Names {
  ours: string;
  theirs: string;
}

/** One change, with its value in each version. */
export interface MergeChange {
  label: string;
  who: Who;
  base?: string;
  ours?: string;
  theirs?: string;
}

export interface MergeNode extends NodeDiff {
  merged: MergeChange[];
}

/** The changes of both sides in one graph. `ours` and `theirs` are missing when that side does not have it. */
export interface MergeGraph extends GraphDiff {
  who?: Who;
  nodes: MergeNode[];
  /** The graph as a whole: deleted on one side and changed on the other, or added twice. */
  conflict?: MergeChange;
  ours?: GraphDiff;
  theirs?: GraphDiff;
}

export interface MergeItem extends TreeItem {
  who?: Who;
  merged: MergeChange[];
}

export interface MergeTree extends TreeDiff {
  items: MergeItem[];
}

export interface MergeCell {
  who?: Who;
  base?: string;
  ours?: string;
  theirs?: string;
}

export interface MergeRow {
  id: string;
  who?: Who;
  state: RowDiff['state'];
  cells: MergeCell[];
}

export interface MergeTable {
  title: string;
  columns: TableDiff['columns'];
  rows: MergeRow[];
}

export interface MergeDiff {
  names: Names;
  /** Missing when both sides added the file. */
  base?: Model;
  ours: Model;
  theirs: Model;
  /** The sides that changed something that Bluediff shows. */
  changed: { ours: boolean; theirs: boolean };
  graphs: MergeGraph[];
  tree?: MergeTree;
  tables: MergeTable[];
}

export interface Conflict {
  target: MergeGraph | MergeTree | MergeTable;
  /** The node, widget or row. Missing when it is the whole graph. */
  id?: string;
  name: string;
  change: MergeChange;
}

export function mergeModels(base: Model | undefined, ours: Model, theirs: Model, names: Names): MergeDiff {
  const from: Model = base ?? { ...theirs, graphs: [], widgets: [], tables: [], blueprint: undefined };
  // The same thing has the same ID in the three versions from here on.
  // The items of lists get the numbers that they have in the common ancestor, or without one, on the other side.
  const numbered = (model: Model, to: Model) => model.tables?.map((t) => renumber(t, to.tables?.find((x) => x.title === t.title)));
  const own = { ...align(ours, from), tables: base ? numbered(ours, base) : ours.tables };
  const other = { ...align(align(theirs, from), own), tables: numbered(theirs, base ?? ours) };
  const [a, b] = [diffModels(from, own, true), diffModels(from, other, true)];

  const byKey = (d: ModelDiff) => new Map(d.graphs.map((g) => [g.key, g]));
  const graphs = pair(byKey(a), byKey(b)).map(([, o, t]) => mergeGraph(o, t, names));
  linkNested(graphs);
  const byTitle = (d: ModelDiff) => new Map(d.tables.map((t) => [t.title, t]));
  const tables = pair(byTitle(a), byTitle(b)).map(([, o, t]) => mergeTable(o, t));
  const changed = (d: ModelDiff) =>
    d.graphs.some((g) => g.state !== 'same') || !!d.tree?.items.some((w) => w.state !== 'same') || d.tables.some((t) => t.rows.some((r) => r.state !== 'same') || t.columns.some((c) => c.state !== 'same'));
  return {
    names, base, ours, theirs,
    changed: { ours: changed(a), theirs: changed(b) },
    graphs: conflictsFirst(graphs),
    tree: a.tree || b.tree ? mergeTree(a.tree, b.tree) : undefined,
    tables,
  };
}

export function conflictsOf(merge: MergeDiff): Conflict[] {
  const out: Conflict[] = [];
  const add = (target: Conflict['target'], id: string | undefined, name: string, changes: MergeChange[]) =>
    out.push(...changes.filter((c) => c.who === 'conflict').map((change) => ({ target, id, name, change })));
  for (const g of merge.graphs) {
    if (g.conflict) add(g, undefined, g.name, [g.conflict]);
    for (const n of g.nodes) add(g, n.id, (n.after ?? n.before)!.title, n.merged);
  }
  for (const w of merge.tree?.items ?? []) add(merge.tree!, w.id, (w.after ?? w.before)!.name, w.merged);
  for (const t of merge.tables) {
    for (const row of t.rows) {
      const { ours, base, theirs } = row.cells[0]!;
      const name = theirs ?? ours ?? base ?? '';
      const cells = row.cells.flatMap((c, i) => (c.who === 'conflict' ? [{ ...c, who: 'conflict' as const, label: t.columns[i]!.name }] : []));
      // Without a cell to show, the row is deleted on one side and changed on the other.
      const gone = (cell: string | undefined) => (cell === undefined ? 'removed' : 'changed');
      add(t, row.id, name, row.who === 'conflict' && !cells.length ? [{ label: 'Row', who: 'conflict', ours: gone(ours), theirs: gone(theirs) }] : cells);
    }
  }
  return out;
}

/** What one side, or both, did to a thing. */
function combine(all: (Who | undefined)[]): Who | undefined {
  const found = new Set(all.filter((w) => w !== undefined));
  if (found.has('conflict')) return 'conflict';
  if (found.has('both') || found.size > 1) return 'both';
  return [...found][0];
}

const who = (ours: boolean, theirs: boolean): Who | undefined => (ours && theirs ? 'both' : ours ? 'ours' : theirs ? 'theirs' : undefined);

function conflictsFirst<T extends { who?: Who; state: State }>(list: T[]): T[] {
  const rank = (x: T) => (x.who === 'conflict' ? 0 : x.state === 'same' ? 3 : x.state === 'moved' ? 2 : 1);
  // `sort` keeps the order of equal items.
  return list.sort((x, y) => rank(x) - rank(y));
}

const mapOf = <T extends { id: string }>(list: T[] | undefined) => new Map((list ?? []).map((x) => [x.id, x]));

// --- The same IDs in all versions ---

/** Gives the things of a version the IDs that the same things have in another one, by the rules that compare two versions. */
function align(model: Model, to: Model): Model {
  const graphs = graphKeys(to);
  const { blueprint } = model;
  return {
    ...model,
    graphs: [...graphKeys(model)].map(([key, graph]) => alignGraph(graph, graphs.get(key))),
    blueprint: blueprint && { ...blueprint, variables: alignItems(blueprint.variables, to.blueprint?.variables), components: alignItems(blueprint.components, to.blueprint?.components) },
    widgets: model.widgets && sameIds(model.widgets, to.widgets ?? []),
  };
}

function alignGraph(graph: Graph, to: Graph | undefined): Graph {
  if (!to) return graph;
  const nodes = new Map<Node, string>();
  const pins = new Map<string, string>();
  const place = (node: string, pin: string) => `${node}\n${pin}`;
  for (const [, old, now] of pairNodes(to, graph)) {
    if (!old || !now) continue;
    nodes.set(now, old.id);
    for (const [pin, before] of matchPins(old.pins, now.pins)) pins.set(place(now.name, pin.id), before.id);
  }
  const newId = (node: string, pin: string) => pins.get(place(node, pin)) ?? pin;
  return {
    ...graph,
    nodes: graph.nodes.map((n) => ({
      ...n,
      id: nodes.get(n) ?? n.id,
      pins: n.pins.map((p) => ({ ...p, id: newId(n.name, p.id), links: p.links?.map((l) => ({ ...l, pin: newId(l.node, l.pin) })) })),
    })),
  };
}

function alignItems<T extends { id: string; name: string }>(list: T[], to: T[] = []): T[] {
  const [here, there] = [mapOf(list), mapOf(to)];
  const names = new Map(to.filter((x) => !here.has(x.id)).map((x) => [x.name, x.id]));
  return list.map((x) => (there.has(x.id) ? x : { ...x, id: names.get(x.name) ?? x.id }));
}

// --- Changes ---

/** Changes of the same node, widget or row, by what they change. */
function mergeChanges(ours: Change[], theirs: Change[]): (MergeChange & { key: string })[] {
  const byKey = (list: Change[]) => new Map(list.map((c) => [c.key, c]));
  const out = pair(byKey(ours), byKey(theirs)).map(([key, o, t]) => {
    const { label, before: base } = (t ?? o)!;
    const same = o && t && sameValue(o.after) === sameValue(t.after);
    return { key, label, base, ours: o ? o.after : base, theirs: t ? t.after : base, who: o && t ? (same ? ('both' as const) : ('conflict' as const)) : o ? ('ours' as const) : ('theirs' as const) };
  });
  // A pin that one side removed and the other changed.
  for (const gone of out) {
    if (!/^pin \S+$/.test(gone.key) || gone.base === undefined) continue;
    const side = gone.who === 'ours' ? 'ours' : 'theirs';
    for (const c of out) if (c.who !== gone.who && c.key.startsWith(`${gone.key} `)) (c.who = 'conflict'), (c[side] = 'pin removed');
  }
  return out;
}

const removedAndChanged = (label: string, ours: boolean): MergeChange => ({ label, who: 'conflict', ours: ours ? 'removed' : 'changed', theirs: ours ? 'changed' : 'removed' });

// --- Graphs ---

interface MergeLink {
  link: LinkDiff;
  base: boolean;
  ours: boolean;
  theirs: boolean;
  /** Who changed it, before looking at the other links of its pins. */
  by?: Who;
  who?: Who;
}

/** Two links that want the same pin, seen from the node of that pin. */
interface LinkConflict {
  pin: string;
  change: MergeChange;
}

function mergeGraph(o: GraphDiff | undefined, t: GraphDiff | undefined, names: Names): MergeGraph {
  const base = o?.before ?? t?.before;
  const [goneO, goneT] = [!!base && !o?.after, !!base && !t?.after];
  const touched = (g: GraphDiff) => g.state !== 'same' && g.state !== 'moved';
  let conflict: MergeChange | undefined;
  if (goneO !== goneT && touched((goneO ? t : o)!)) conflict = removedAndChanged('Graph', goneO);
  else if (!base && o && t && !o.nodes.some((n) => t.nodes.some((m) => m.id === n.id)) && o.nodes.length + t.nodes.length) {
    conflict = { label: 'Graph with the same name', who: 'conflict', ours: 'added', theirs: 'added' };
  }
  // The graph is shown as the side that kept it has it: marking each node as deleted would say nothing more.
  const [oursHere, theirsHere] = [conflict && goneO ? undefined : o, conflict && goneT ? undefined : t];

  const [nodesO, nodesT] = [mapOf(oursHere?.nodes), mapOf(theirsHere?.nodes)];
  const titles = (id: string) => ((nodesT.get(id) ?? nodesO.get(id))!.after ?? (nodesT.get(id) ?? nodesO.get(id))!.before)!.title;
  const { links, conflicts } = mergeLinks(oursHere, theirsHere, titles, (t ?? o)!.kind);
  const linksOf = new Map<string, MergeLink[]>();
  for (const l of links) for (const id of new Set([l.link.from.node, l.link.to.node])) linksOf.has(id) ? linksOf.get(id)!.push(l) : linksOf.set(id, [l]);
  const nodes = pair(nodesO, nodesT).map(([id, a, b]) => mergeNode(id, a, b, linksOf.get(id) ?? [], conflicts.get(id) ?? [], names));

  // Links are drawn between the pins of the merged nodes.
  const pins = new Map(nodes.flatMap((n) => n.pins.map((p) => [`${n.id}\n${(p.before ?? p.after)!.id}`, (p.after ?? p.before)!] as const)));
  const end = (e: LinkEnd): LinkEnd => ({ node: e.node, pin: pins.get(`${e.node}\n${e.pin.id}`) ?? e.pin });
  const merged = links.map(({ link, base, who }): LinkDiff => ({ state: !base ? 'added' : who ? 'removed' : 'same', who, from: end(link.from), to: end(link.to) }));

  const marks = (state: (s: State) => boolean) => combine(nodes.filter((n) => state(n.state)).map((n) => n.who));
  const own = marks((s) => s !== 'moved' && s !== 'same');
  const state: State = !base ? 'added' : conflict ? 'changed' : goneO || goneT ? 'removed' : own ? 'changed' : marks((s) => s === 'moved') ? 'moved' : 'same';
  const whole = !base ? who(!!o, !!t) : who(goneO, goneT);
  const inner = own ?? marks((s) => s === 'moved');
  const { key, name, kind, inside } = (t ?? o)!;
  const graph: MergeGraph = {
    key, name, kind, inside, state, nodes, links: merged, conflict,
    before: base, after: t?.after ?? o?.after,
    who: conflict || inner === 'conflict' ? 'conflict' : (whole ?? inner),
  };
  const byLink = new Map(links.map((l) => [linkKey(l.link), l.who]));
  const side = (g: GraphDiff | undefined) => (g?.after ? markSide(g, mapOf(nodes), byLink) : undefined);
  return { ...graph, ours: side(o), theirs: side(t) };
}

const linkKey = ({ from, to }: LinkDiff) => [from.node, from.pin.id, to.node, to.pin.id].join('\n');

/** The graph of one side, with the marks of the comparison. */
function markSide(graph: GraphDiff, merged: Map<string, MergeNode>, links: Map<string, Who | undefined>): GraphDiff {
  const nodes = graph.nodes.map((n): NodeDiff => {
    const all = merged.get(n.id);
    if (!all || n.state === 'same') return n;
    const pins = new Map(all.pins.map((p) => [(p.before ?? p.after)!.id, p.who]));
    return { ...n, who: all.who, about: all.about, pins: n.pins.map((p) => (p.state === 'same' ? p : { ...p, who: pins.get((p.before ?? p.after)!.id) })) };
  });
  return { ...graph, nodes, links: graph.links.map((l) => (l.state === 'same' ? l : { ...l, who: links.get(linkKey(l)) })) };
}

/** Whether a pin can only have one link, so that two new ones cannot both stay. */
const holdsOne = (pin: Pin, kind: Graph['kind']) => kind !== 'stateMachine' && (pin.type.category === 'exec') === pin.output;

function mergeLinks(o: GraphDiff | undefined, t: GraphDiff | undefined, title: (node: string) => string, kind: Graph['kind']) {
  const byKey = (g: GraphDiff | undefined) => new Map(g?.links.map((l) => [linkKey(l), l]));
  const links = pair(byKey(o), byKey(t)).map(([, a, b]): MergeLink => {
    const base = (a ?? b)!.state !== 'added';
    const has = (g: GraphDiff | undefined, l: LinkDiff | undefined) => (g ? !!l && l.state !== 'removed' : base);
    const [ours, theirs] = [has(o, a), has(t, b)];
    const by = who(ours !== base, theirs !== base);
    return { link: (b ?? a)!, base, ours, theirs, by, who: by };
  });

  const ends = new Map<string, { end: LinkEnd; links: { other: LinkEnd; link: MergeLink }[] }>();
  for (const link of links) {
    const { from, to } = link.link;
    for (const [end, other] of [[from, to], [to, from]] as const) {
      if (!holdsOne(end.pin, kind)) continue;
      const key = `${end.node}\n${end.pin.id}`;
      const found = ends.get(key) ?? { end, links: [] };
      found.links.push({ other, link });
      ends.set(key, found);
    }
  }
  const conflicts = new Map<string, LinkConflict[]>();
  for (const { end, links: here } of ends.values()) {
    const at = (side: 'base' | 'ours' | 'theirs') => here.filter((l) => l.link[side]).map(({ other }) => [title(other.node), pinName(other.pin)].filter(Boolean).join(' · ')).join(', ') || 'no link';
    const differ = (a: 'ours' | 'theirs', b: 'base' | 'theirs') => here.some((l) => l.link[a] !== l.link[b]);
    if (!differ('ours', 'base') || !differ('theirs', 'base') || !differ('ours', 'theirs')) continue;
    for (const { link } of here) if (link.who) link.who = 'conflict';
    const change: MergeChange = { label: `Link of ${pinName(end.pin) || (end.pin.output ? 'Output' : 'Input')}`, who: 'conflict', base: at('base'), ours: at('ours'), theirs: at('theirs') };
    conflicts.set(end.node, [...(conflicts.get(end.node) ?? []), { pin: end.pin.id, change }]);
  }
  return { links, conflicts };
}

function mergeNode(id: string, o: NodeDiff | undefined, t: NodeDiff | undefined, links: MergeLink[], linkConflicts: LinkConflict[], names: Names): MergeNode {
  const node = nodeOf(id, o, t, links, linkConflicts);
  const text = node.state[0]!.toUpperCase() + node.state.slice(1);
  if (node.who) node.about = node.who === 'conflict' ? 'Conflict' : `${text} · ${node.who === 'both' ? 'both sides' : names[node.who]}`;
  return node;
}

function nodeOf(id: string, o: NodeDiff | undefined, t: NodeDiff | undefined, links: MergeLink[], linkConflicts: LinkConflict[]): MergeNode {
  const base = o?.before ?? t?.before;
  const start = { id, moved: false, before: base, changes: [], inside: [], insideChanged: false };
  const mark = (pins: PinDiff[], who: Who) => pins.map((p) => (p.state === 'same' ? p : { ...p, who }));

  if (!base) {
    if (!o || !t) return { ...start, ...(o ?? t)!, inside: [], state: 'added', who: o ? 'ours' : 'theirs', merged: [], pins: mark((o ?? t)!.pins, o ? 'ours' : 'theirs') };
    // Both have the same new node: one branch took it from the other. Only what is different is a conflict.
    const { changes, pins } = diffNode(id, o.after, t.after, false, false);
    const merged = [...changes.map((c): MergeChange => ({ label: c.label, who: 'conflict', ours: c.before, theirs: c.after })), ...linkConflicts.map((c) => c.change)];
    return {
      ...start, state: 'added', who: merged.length ? 'conflict' : 'both', merged, after: t.after,
      pins: pins.map((p) => (p.state === 'same' ? { state: 'added', after: p.after, who: 'both' } : { state: 'changed', after: p.after ?? p.before, ours: p.before, who: 'conflict' })),
    };
  }

  const [goneO, goneT] = [!!o && !o.after, !!t && !t.after];
  if (goneO && goneT) return { ...start, state: 'removed', who: 'both', merged: [], pins: mark(o!.pins, 'both') };
  if (goneO || goneT) {
    const [other, side] = goneO ? [t, 'theirs' as const] : [o, 'ours' as const];
    // Its links to other nodes that are gone too are no reason to keep it.
    const kept = other && (other.changes.length > 0 || links.some((l) => !l.base && l[side]));
    if (!kept) return { ...start, state: 'removed', who: goneO ? 'ours' : 'theirs', merged: [], pins: mark((goneO ? o! : t!).pins, goneO ? 'ours' : 'theirs') };
    const changes = goneO ? mergeChanges([], other.changes) : mergeChanges(other.changes, []);
    for (const c of changes) c[goneO ? 'ours' : 'theirs'] = 'removed';
    return { ...start, state: 'changed', who: 'conflict', after: other.after, merged: [removedAndChanged('Node', goneO), ...changes], pins: mark(other.pins, side) };
  }

  const merged = mergeChanges(o?.changes ?? [], t?.changes ?? []);
  // A new link hides the value of a pin: a new value on the other side would be lost.
  for (const c of merged) {
    if (c.who !== 'ours' && c.who !== 'theirs') continue;
    const other = c.who === 'ours' ? 'theirs' : 'ours';
    const link = links.find((l) => l.link.to.node === id && c.key === `${pinKey(l.link.to.pin.id)} default` && l[other] !== l.base);
    if (link) (c.who = 'conflict'), (c[other] = link[other] ? 'a link' : 'no link');
  }
  const inConflict = merged.filter((c) => c.who === 'conflict').map((c) => `${c.key} `);
  const pins = mergePins(o, t, (pin) => linkConflicts.some((c) => c.pin === pin) || inConflict.some((key) => key.startsWith(`${pinKey(pin)} `)));

  const [a, b] = [o?.after ?? base, t?.after ?? base];
  const pick = <K extends keyof Node>(key: K) => (JSON.stringify(b[key]) === JSON.stringify(base[key]) ? a[key] : b[key]);
  const after: Node = { ...b, pins: pins.map((p) => (p.after ?? p.before)!) };
  for (const key of ['class', 'title', 'subtitle', 'comment', 'enabledState', 'x', 'y', 'width', 'height', 'properties'] as const) Object.assign(after, { [key]: pick(key) });

  // A conflict about a link is one of the node whose pin can only have one, not of the nodes on the other ends.
  const all = [...merged, ...linkConflicts.map((c) => c.change)];
  const own = combine([...all.map((c) => c.who), ...links.map((l) => l.by)]);
  const moved = who(!!o?.moved, !!t?.moved);
  return { ...start, after, pins, merged: all, moved: !!moved, state: own ? 'changed' : moved ? 'moved' : 'same', who: own ?? moved };
}

function mergePins(o: NodeDiff | undefined, t: NodeDiff | undefined, inConflict: (pin: string) => boolean): PinDiff[] {
  const byId = (n: NodeDiff | undefined) => new Map(n?.pins.map((p) => [(p.before ?? p.after)!.id, p]));
  return pair(byId(o), byId(t)).map(([id, a, b]): PinDiff => {
    const base = a?.before ?? b?.before;
    // A side without this node in its list has not changed it.
    const now = (n: NodeDiff | undefined, p: PinDiff | undefined) => (n ? p?.after : base);
    const [ours, theirs] = [now(o, a), now(t, b)];
    if (inConflict(id)) return { state: 'changed', who: 'conflict', before: base, after: theirs ?? ours ?? base, ours };
    if (!base) return { state: 'added', who: who(!!ours, !!theirs), after: theirs ?? ours };
    if (!ours || !theirs) return { state: 'removed', who: who(!ours, !theirs), before: base };
    const pin = { ...theirs };
    for (const key of ['default', 'name', 'label', 'type', 'hidden', 'advanced'] as const) {
      if (JSON.stringify(theirs[key]) === JSON.stringify(base[key])) Object.assign(pin, { [key]: ours[key] });
    }
    // Only says whether there is one: links are drawn from their own list.
    pin.links = [...(ours.links ?? []), ...(theirs.links ?? [])];
    const by = who(a?.state === 'changed', b?.state === 'changed');
    return { state: by ? 'changed' : 'same', who: by, before: base, after: pin };
  });
}

// --- Widgets ---

function mergeTree(o: TreeDiff | undefined, t: TreeDiff | undefined): MergeTree {
  const [ours, theirs] = [mapOf(o?.items), mapOf(t?.items)];
  const items = new Map(pair(ours, theirs).map(([id, a, b]) => [id, mergeItem(id, a, b, !!o, !!t, (t ?? o)!.title.replace(/s$/, ''))]));
  // The tree holds the widgets of all versions, each in the parent where it is now.
  const parent = (id: string) => (items.get(id)!.after ?? items.get(id)!.before)!.parent;
  const lists = [o, t].map((tree) => children((tree?.items ?? []).map((w) => ({ ...(w.after ?? w.before)!, id: w.id, parent: parent(w.id) }))));
  const out: MergeItem[] = [];
  const seen = new Set<string>();
  const add = (id: string, depth: number) => {
    const [a = [], b = []] = lists.map((l) => l.get(id));
    for (const child of mergeOrder(a, b, new Set(b))) {
      if (seen.has(child)) continue;
      seen.add(child);
      out.push({ ...items.get(child)!, depth });
      add(child, depth + 1);
    }
  };
  add('', 0);
  // Two moves can put two widgets inside each other. They must not disappear.
  for (const [id, item] of items) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ ...item, depth: 0 });
    add(id, 1);
  }
  return { title: (t ?? o)!.title, items: out };
}

function mergeItem(id: string, o: TreeItem | undefined, t: TreeItem | undefined, hasO: boolean, hasT: boolean, word: string): MergeItem {
  const base = o?.before ?? t?.before;
  const start = { id, depth: 0, moved: false, changes: [], before: base, merged: [] };
  if (!base) {
    if (!o || !t) return { ...start, state: 'added', who: o ? 'ours' : 'theirs', after: (o ?? t)!.after };
    const [a, b] = [o.after!, t.after!];
    const differ = JSON.stringify([a.class, a.parent, a.slot, a.properties]) !== JSON.stringify([b.class, b.parent, b.slot, b.properties]);
    return { ...start, state: 'added', who: differ ? 'conflict' : 'both', after: b, merged: differ ? [{ label: `${word} with the same name`, who: 'conflict', ours: 'added', theirs: 'added' }] : [] };
  }
  const [goneO, goneT] = [hasO && !o?.after, hasT && !t?.after];
  if (goneO || goneT) {
    const other = goneO ? t : o;
    if (goneO !== goneT && other?.changes.length) return { ...start, state: 'changed', who: 'conflict', after: other.after, merged: [removedAndChanged(word, goneO)] };
    return { ...start, state: 'removed', who: who(goneO, goneT) };
  }
  const merged = mergeChanges(o?.changes ?? [], t?.changes ?? []);
  const moved = who(!!o?.moved, !!t?.moved);
  const [a, b] = [o?.after ?? base, t?.after ?? base];
  const after = { ...b, parent: b.parent === base.parent ? a.parent : b.parent, name: b.name === base.name ? a.name : b.name };
  const onlyMoved = merged.every((c) => c.key === 'parent');
  return { ...start, after, merged, moved: !!moved, state: onlyMoved ? (moved ? 'moved' : 'same') : 'changed', who: combine([...merged.map((c) => c.who), moved]) };
}

// --- Tables ---

function mergeTable(o: TableDiff | undefined, t: TableDiff | undefined): MergeTable {
  const byName = (table: TableDiff | undefined) => new Map(table?.columns.map((c, i) => [c.name, { ...c, i }]));
  const columns = pair(byName(o), byName(t));
  const rows = pair(mapOf(o?.rows), mapOf(t?.rows)).map(([id, a, b]) => {
    const base = [a, b].some((r) => r && r.state !== 'added');
    // A table without changes is still there, so a missing row or table is one that this side never had.
    const has = (table: TableDiff | undefined, r: RowDiff | undefined) => (table ? !!r && r.state !== 'removed' : base);
    const [ours, theirs] = [has(o, a), has(t, b)];
    const cells = columns.map(([name, x, y]): MergeCell => {
      const [p, q] = [x && a?.cells[x.i], y && b?.cells[y.i]];
      const cell: MergeCell = { base: p?.before ?? q?.before };
      cell.ours = ours ? (x && x.state !== 'removed' ? p?.after : cell.base) : undefined;
      cell.theirs = theirs ? (y && y.state !== 'removed' ? q?.after : cell.base) : undefined;
      // A new column is one change, not one in each row.
      if (base && ours && theirs && x?.state !== 'added' && y?.state !== 'added') cell.who = whoOfCell(cell, name);
      else if (!base && ours && theirs && sameValue(cell.ours) !== sameValue(cell.theirs)) cell.who = 'conflict';
      return cell;
    });
    const changed = (r: RowDiff | undefined) => r?.state === 'changed';
    const row: MergeRow = { id, cells, state: 'same' };
    if (!base) (row.state = 'added'), (row.who = combine([who(ours, theirs), ...cells.map((c) => c.who)]));
    else if (!ours || !theirs) {
      const collide = ours !== theirs && changed(ours ? a : b);
      (row.state = collide ? 'changed' : 'removed'), (row.who = collide ? 'conflict' : who(!ours, !theirs));
    } else if ((row.who = combine(cells.map((c) => c.who)))) row.state = 'changed';
    return row;
  });
  return {
    title: (t ?? o)!.title,
    columns: columns.map(([name, a, b]) => ({ name, state: (b?.state === 'same' ? a?.state : b?.state) ?? a?.state ?? 'same' })),
    rows: conflictsFirst(rows),
  };
}

function whoOfCell({ base, ours, theirs }: MergeCell, column: string): Who | undefined {
  const differ = (a?: string, b?: string) => sameValue(a) !== sameValue(b);
  const by = who(differ(ours, base), differ(theirs, base));
  if (by !== 'both' || !differ(ours, theirs)) return by;
  // The settings of a variable or a component, one in each line. Two different ones are not a conflict.
  if (column !== 'Settings') return 'conflict';
  const [a, b, c] = [ours, base, theirs].map((text = '') => new Map(text.split('\n').map((line) => [line.split(' = ')[0]!, line])));
  const names = new Set([...a!.keys(), ...b!.keys(), ...c!.keys()]);
  const collide = [...names].some((n) => a!.get(n) !== b!.get(n) && c!.get(n) !== b!.get(n) && a!.get(n) !== c!.get(n));
  return collide ? 'conflict' : 'both';
}
