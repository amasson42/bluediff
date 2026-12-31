// Compares two versions of an asset. Works on the model only: nothing here knows about the page.

import type { Component, Entry, Graph, Model, Node, Pin, Table, Variable } from '../model';
import { renumber } from './lists';
import { readable } from './names';
import { diffWidgets, type TreeDiff } from './tree';

/** In a comparison of three versions: which side made a change. `both` is without a conflict: the same change, or other parts of the same thing. */
export type Who = 'ours' | 'theirs' | 'both' | 'conflict';
export type State = 'added' | 'removed' | 'changed' | 'moved' | 'same';

export interface ModelDiff {
  /** True when there is only one version to show, for an added or deleted file. Every state is then `same`. */
  single: boolean;
  before?: Model;
  after?: Model;
  /** Changed ones first. */
  graphs: GraphDiff[];
  /** The widgets of a UI widget. */
  tree?: TreeDiff;
  tables: TableDiff[];
}

export interface GraphDiff {
  key: string;
  name: string;
  kind: Graph['kind'];
  /** Title of the node that contains this graph, for a collapsed graph. */
  inside?: string;
  state: State;
  before?: Graph;
  after?: Graph;
  nodes: NodeDiff[];
  links: LinkDiff[];
}

export interface NodeDiff {
  id: string;
  state: State;
  /** Also true for a changed node that was moved or resized. */
  moved: boolean;
  before?: Node;
  after?: Node;
  pins: PinDiff[];
  changes: Change[];
  /** Keys of the graphs inside this node: a collapsed graph, a state, the rule of a transition. */
  inside: string[];
  who?: Who;
  /** For people, with `who`: "changed in main". */
  about?: string;
  /** True when one of them, or a graph further inside, is not the same. */
  insideChanged: boolean;
}

export interface PinDiff {
  state: 'added' | 'removed' | 'changed' | 'same';
  before?: Pin;
  after?: Pin;
  who?: Who;
  /** In a conflict, the pin on our side. `after` is then theirs. */
  ours?: Pin;
}

/** One line for people: "label: before → after". */
export interface Change {
  /** Says what changed, for two changes of the same version to be compared. Unique in its node or widget. */
  key: string;
  label: string;
  before?: string;
  after?: string;
}

export interface LinkEnd {
  /** ID of the node. */
  node: string;
  pin: Pin;
}

export interface LinkDiff {
  state: 'added' | 'removed' | 'same';
  who?: Who;
  from: LinkEnd;
  to: LinkEnd;
}

export interface TableDiff {
  title: string;
  columns: ColumnDiff[];
  rows: RowDiff[];
}

export interface ColumnDiff {
  name: string;
  state: 'added' | 'removed' | 'same';
}

export interface RowDiff {
  id: string;
  /** `moved`: an item of a list that is the same in another place. Its first cell has both places. */
  state: State;
  cells: { before?: string; after?: string }[];
}

/** Editor state that says nothing about what the Blueprint does. */
const IGNORED = new Set([
  'AdvancedPinDisplay',
  'ErrorMsg',
  'ErrorType',
  'NodeUpgradeMessage',
  'bCommentBubblePinned',
  'bCommentBubbleVisible',
  'bHasCompilerMessage',
  'bMadeAfterOverridePinRemoval',
]);

/** `numbered`: the lists in the settings already have the same numbers in both versions. */
export function diffModels(before: Model | undefined, after: Model | undefined, numbered = false): ModelDiff {
  const single = !before || !after;
  // Not in a merge: its versions are compared with each other too.
  const old = single ? undefined : numbered ? before : sameNodes(before, after);
  const now = after ?? before;
  if (!now) throw new Error('There is nothing to compare.');

  const graphs = pair(graphKeys(old), graphKeys(now)).map(([key, b, a]) => diffGraph(key, b, a, single, old, now));
  linkNested(graphs);
  const rank = (g: GraphDiff) => ['changed', 'added', 'removed', 'moved', 'same'].indexOf(g.state);
  // `sort` keeps the order of equal items.
  graphs.sort((x, y) => rank(x) - rank(y));
  return { single, before: old ?? before, after, graphs, tree: diffWidgets(old?.widgets, now.widgets, single, now.treeTitle ?? old?.treeTitle), tables: tables(old, now, single, numbered) };
}

/**
 * A script can make a whole graph again, with new IDs for all its nodes. Then a node is the closest one of the same
 * kind and title. The old nodes get the IDs of the new ones.
 */
function sameNodes(before: Model, after: Model): Model {
  const others = graphKeys(after);
  const keys = new Map([...graphKeys(before)].map(([key, g]) => [g, key]));
  const graphs = before.graphs.map((graph) => {
    const now = others.get(keys.get(graph)!)?.nodes ?? [];
    const ids = new Set(graph.nodes.map((n) => n.id));
    if (!now.length || now.some((n) => ids.has(n.id))) return graph;
    const kind = (n: Node) => [n.class, n.title, n.subtitle].join('\n');
    const left = new Map<string, Node[]>();
    for (const n of now) left.set(kind(n), [...(left.get(kind(n)) ?? []), n]);
    const pairs = graph.nodes.flatMap((b) => (left.get(kind(b)) ?? []).map((a) => ({ a, b, far: Math.abs(a.x - b.x) + Math.abs(a.y - b.y) })));
    const found = new Map<Node, Node>();
    const used = new Set<Node>();
    for (const { a, b } of pairs.sort((x, y) => x.far - y.far)) if (!found.has(b) && !used.has(a)) found.set(b, a), used.add(a);
    const taken = new Set([...found.values()].map((a) => a.name));
    // Links go to names: one that is gone must not have the new name of another.
    const names = new Map(graph.nodes.map((b) => [b.name, found.get(b)?.name ?? (taken.has(b.name) ? `${b.name} before` : b.name)]));
    const link = (l: { node: string; pin: string }) => ({ ...l, node: names.get(l.node) ?? l.node });
    return { ...graph, nodes: graph.nodes.map((n) => ({ ...n, id: found.get(n)?.id ?? n.id, name: names.get(n.name) ?? n.name, pins: n.pins.map((p) => ({ ...p, links: p.links?.map(link) })) })) };
  });
  return { ...before, graphs };
}

/** Tells each node which graphs are inside it. */
export function linkNested(graphs: GraphDiff[]) {
  const nodes = new Map(graphs.flatMap((g) => g.nodes.map((node) => [node.id, { node, graph: g }] as const)));
  for (const graph of graphs) {
    const owners = new Set([graph.before?.owner, graph.after?.owner]);
    for (const id of owners) if (id) nodes.get(id)?.node.inside.push(graph.key);
    if (graph.state === 'same') continue;
    // Up to the first graph: each node on the way leads to the change.
    let owner = (graph.after ?? graph.before)!.owner;
    for (const seen = new Set<string>(); owner && !seen.has(owner); ) {
      seen.add(owner);
      const above = nodes.get(owner);
      if (!above) break;
      above.node.insideChanged = true;
      owner = (above.graph.after ?? above.graph.before)!.owner;
    }
  }
}

/** Graphs by name. A nested graph is only unique inside its node, and some names repeat. */
export function graphKeys(model: Model | undefined): Map<string, Graph> {
  const out = new Map<string, Graph>();
  for (const graph of model?.graphs ?? []) {
    const base = graph.owner ? `${graph.owner}/${graph.name}` : graph.name;
    let key = base;
    for (let i = 2; out.has(key); i++) key = `${base}#${i}`;
    out.set(key, graph);
  }
  return out;
}

/** Joins two maps, in the order of the second one, then what is only in the first. */
export function pair<T>(before: Map<string, T>, after: Map<string, T>): [string, T | undefined, T | undefined][] {
  const out: [string, T | undefined, T | undefined][] = [...after].map(([key, a]) => [key, before.get(key), a]);
  for (const [key, b] of before) if (!after.has(key)) out.push([key, b, undefined]);
  return out;
}

const byId = <T extends { id: string }>(list: T[] | undefined) => new Map((list ?? []).map((x) => [x.id, x]));

export function diffGraph(key: string, before: Graph | undefined, after: Graph | undefined, single: boolean, old: Model | undefined, now: Model): GraphDiff {
  const graph = (after ?? before)!;
  const links = diffLinks(before, after, single);
  const linked = new Set(links.filter((l) => l.state !== 'same').flatMap((l) => [l.from.node, l.to.node]));

  const nodes = pairNodes(before, after).map(([id, b, a]) => diffNode(id, b, a, single, linked.has(id)));
  let state: State = 'same';
  if (!single) {
    if (!before) state = 'added';
    else if (!after) state = 'removed';
    else if (nodes.some((n) => n.state !== 'same' && n.state !== 'moved')) state = 'changed';
    else if (nodes.some((n) => n.state === 'moved')) state = 'moved';
  }
  const owner = graph.owner && (after ? now : old)?.graphs.flatMap((g) => g.nodes).find((n) => n.id === graph.owner);
  return { key, name: graph.name, kind: graph.kind, inside: owner ? owner.title : undefined, state, before, after, nodes, links };
}

/** Nodes by ID. A comment box that was made again has a new ID: its text and closest position find it. */
export function pairNodes(before: Graph | undefined, after: Graph | undefined) {
  const old = byId(before?.nodes);
  const now = byId(after?.nodes);
  const isComment = (n: Node) => n.class === 'EdGraphNode_Comment';
  const left = [...old.values()].filter((n) => isComment(n) && !now.has(n.id));
  for (const a of now.values()) {
    if (!isComment(a) || old.has(a.id)) continue;
    const distance = (b: Node) => Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    const match = left.filter((b) => b.comment === a.comment).sort((x, y) => distance(x) - distance(y))[0];
    if (!match) continue;
    left.splice(left.indexOf(match), 1);
    old.delete(match.id);
    old.set(a.id, match);
  }
  return pair(old, now);
}

export function diffNode(id: string, before: Node | undefined, after: Node | undefined, single: boolean, linksChanged: boolean): NodeDiff {
  const pins = diffPins(before, after, single);
  if (single || !before || !after) {
    return { id, state: single ? 'same' : after ? 'added' : 'removed', moved: false, before, after, pins, changes: [], inside: [], insideChanged: false };
  }
  const changes: Change[] = [];
  const compare = (label: string, b = '', a = '') => {
    if (b !== a) changes.push({ key: label, label, before: b, after: a });
  };
  const free = after.class === 'AnimStateTransitionNode';
  compare('Comment', before.comment, after.comment);
  compare('State', before.enabledState || 'Enabled', after.enabledState || 'Enabled');
  compare('Class', before.class, after.class);
  changes.push(...diffEntries(before.properties, after.properties));
  // The title comes from the settings: only say it when nothing else explains the new title. The title of a transition has the names of its states.
  if (!changes.length && !free) compare('Title', before.title, after.title);
  for (const pin of pins) changes.push(...pinChanges(pin));
  // Decorators run in this order.
  const kept = pins.filter((pin) => pin.before && pin.after?.type.category === 'part');
  const order = (place: (pin: PinDiff) => number) => [...kept].sort((a, b) => place(a) - place(b)).map((pin) => pinName(pin.after!)).join('\n');
  compare('Order', order((pin) => before.pins.indexOf(pin.before!)), order((pin) => after.pins.indexOf(pin.after!)));

  // The editor places a transition between its two states: it moves with them.
  const moved = !free && (before.x !== after.x || before.y !== after.y || before.width !== after.width || before.height !== after.height);
  const state = changes.length || linksChanged ? 'changed' : moved ? 'moved' : 'same';
  return { id, state, moved, before, after, pins, changes, inside: [], insideChanged: false };
}

export function diffEntries(before: Entry[], after: Entry[]): Change[] {
  return pair(entryMap(before), entryMap(after))
    .filter(([, b = '', a = '']) => sameValue(b) !== sameValue(a))
    .map(([name, b = '', a = '']) => ({ key: `setting ${name}`, label: settingName(name), before: b, after: a }));
}

/** "Brush.bIsSet" becomes "Brush, Is Set". */
export const settingName = (name: string) => name.split('.').map(readable).join(', ');

function entryMap(entries: Entry[]): Map<string, string> {
  return new Map(entries.filter((e) => !IGNORED.has(e.name)).map((e) => [e.name, e.value]));
}

/** Pins by ID, then by name and side: the editor sometimes gives a pin a new ID. */
export function matchPins(before: Pin[], after: Pin[]): Map<Pin, Pin> {
  const out = new Map<Pin, Pin>();
  const ids = byId(before);
  const used = new Set<Pin>();
  for (const a of after) {
    const b = ids.get(a.id);
    if (b) out.set(a, b), used.add(b);
  }
  for (const a of after) {
    if (out.has(a)) continue;
    const b = before.find((x) => !used.has(x) && x.name === a.name && x.output === a.output);
    if (b) out.set(a, b), used.add(b);
  }
  return out;
}

function diffPins(before: Node | undefined, after: Node | undefined, single: boolean): PinDiff[] {
  if (!before || !after) {
    const state = single ? 'same' : after ? 'added' : 'removed';
    return (after ?? before)!.pins.map((pin) => ({ state, [after ? 'after' : 'before']: pin }));
  }
  const matches = matchPins(before.pins, after.pins);
  const out: PinDiff[] = after.pins.map((a) => {
    const b = matches.get(a);
    const pin: PinDiff = { state: b ? 'same' : 'added', before: b, after: a };
    if (b && pinChanges(pin).length) pin.state = 'changed';
    return pin;
  });
  const kept = new Set(matches.values());
  for (const b of before.pins) if (!kept.has(b)) out.push({ state: 'removed', before: b });
  return out;
}

function pinChanges({ before, after }: PinDiff): Change[] {
  const pin = (after ?? before)!;
  const name = pinName(pin);
  const key = pinKey((before ?? pin).id);
  const word = pin.type.category === 'part' ? 'Part' : pin.hidden ? 'Hidden pin' : 'Pin';
  if (!before || !after) return [{ key, label: `${word} ${after ? 'added' : 'removed'}`, [after ? 'after' : 'before']: name }];

  const hidden = before.hidden && after.hidden;
  const out: Change[] = [];
  const compare = (part: string, label: string, b = '', a = '') => {
    if (b !== a) out.push({ key: `${key} ${part}`, label, before: b, after: a });
  };
  if (sameValue(before.default) !== sameValue(after.default)) compare('default', name ? `Default of ${name}` : 'Value', before.default, after.default);
  if (!hidden) {
    compare('name', `Name of ${name}`, pinName(before), pinName(after));
    compare('type', `Type of ${name}`, before.type.display, after.type.display);
    if (!!before.hidden !== !!after.hidden) out.push({ key, label: after.hidden ? 'Pin removed' : 'Pin added', [after.hidden ? 'before' : 'after']: name });
  }
  return out;
}

export const pinKey = (id: string) => `pin ${id}`;

/** Engine versions write numbers differently: 1.0 and 1.000000 are the same value. */
export function sameValue(value = ''): string {
  return /^-?\d+\.\d+$/.test(value) ? String(Number(value)) : value;
}

export function pinName(pin: Pin): string {
  return pin.label || readable(pin.name);
}

function diffLinks(before: Graph | undefined, after: Graph | undefined, single: boolean): LinkDiff[] {
  // Pins of the old version take the ID of the pin they became.
  const newIds = new Map<Pin, string>();
  const afterNodes = byId(after?.nodes);
  for (const b of before?.nodes ?? []) {
    const a = afterNodes.get(b.id);
    if (a) for (const [now, old] of matchPins(b.pins, a.pins)) newIds.set(old, now.id);
  }
  const old = linksOf(before, (pin) => newIds.get(pin) ?? pin.id);
  const now = linksOf(after, (pin) => pin.id);
  return pair(old, now).map(([, b, a]) => ({ state: single || (a && b) ? 'same' : a ? 'added' : 'removed', ...(a ?? b)! }));
}

/** Every link once, from its output to its input. */
function linksOf(graph: Graph | undefined, pinId: (pin: Pin) => string): Map<string, { from: LinkEnd; to: LinkEnd }> {
  const out = new Map<string, { from: LinkEnd; to: LinkEnd }>();
  const names = new Map((graph?.nodes ?? []).map((n) => [n.name, { node: n, pins: byId(n.pins) }]));
  for (const node of graph?.nodes ?? []) {
    for (const pin of node.pins) {
      for (const link of pin.links ?? []) {
        const other = names.get(link.node);
        const otherPin = other?.pins.get(link.pin);
        if (!other || !otherPin) continue; // The parser already gives a warning.
        const here = { node: node.id, pin };
        const there = { node: other.node.id, pin: otherPin };
        const [from, to] = pin.output ? [here, there] : [there, here];
        out.set([from.node, pinId(from.pin), to.node, pinId(to.pin)].join('\n'), { from, to });
      }
    }
  }
  return out;
}

function tables(before: Model | undefined, after: Model, single: boolean, numbered: boolean): TableDiff[] {
  const own = pair(tableMap(before), tableMap(after)).map(([, b, a]) => diffTable(b && !numbered ? renumber(b, a, true) : b, a, single));
  const b = before?.blueprint;
  const a = after.blueprint;
  const text = (list: Entry[]) => list.map((e) => `${e.name} = ${e.value}`);
  const about = (x: Model['blueprint']): Map<string, string[]> =>
    new Map(x ? [['parent', ['Parent class', x.parent]], ['interfaces', ['Interfaces', x.interfaces.join('\n')]]] : []);
  const variable = (v: Variable) => [v.name, v.type, v.default, text(v.settings).join('\n')];
  const component = (c: Component) => [c.name, c.class, c.parent, text(c.properties).join('\n')];

  const out: TableDiff[] = [
    table('Class', ['', 'Value'], about(b), about(a), single),
    table('Variables', ['Name', 'Type', 'Default', 'Settings'], ...rows(b?.variables, a?.variables, variable), single),
    table('Components', ['Name', 'Class', 'Attached to', 'Settings'], ...rows(b?.components, a?.components, component), single),
    table('Class defaults', ['Name', 'Value'], ...rows(entriesWithId(b?.defaults), entriesWithId(a?.defaults), (e) => [e.name, e.value]), single),
  ];
  return [...own, ...out].filter((t) => t.rows.length);
}

const tableMap = (model: Model | undefined) => new Map((model?.tables ?? []).map((t) => [t.title, t]));

/** A table whose columns can change too. A new column does not make every row a changed row. */
function diffTable(before: Table | undefined, after: Table | undefined, single: boolean): TableDiff {
  const places = (t: Table | undefined) => new Map((t?.columns ?? []).map((name, i) => [name, i]));
  const columns = pair(places(before), places(after));
  const byRow = (t: Table | undefined, side: 1 | 2) => new Map((t?.rows ?? []).map((r) => [r.id, columns.map((c) => (c[side] === undefined ? undefined : r.cells[c[side]]))]));
  const out = table((after ?? before)!.title, columns.map((c) => c[0]), byRow(before, 1), byRow(after, 2), single, (i) => columns[i]![1] !== undefined && columns[i]![2] !== undefined);
  if (before && after) out.columns.forEach((c, i) => (c.state = columns[i]![1] === undefined ? 'added' : columns[i]![2] === undefined ? 'removed' : 'same'));
  if (out.columns.map((c) => c.name).join() === 'Name,Value') out.rows = joinMoved(out.rows);
  return out;
}

/** One row for an item that moved, with a line for each of its settings. The settings of a list have the number of the item in their name. */
function joinMoved(rows: RowDiff[]): RowDiff[] {
  const items = new Map<string, RowDiff>();
  return rows.flatMap((row) => {
    const [{ before: old, after: now }, value] = row.cells as [RowDiff['cells'][number], RowDiff['cells'][number]];
    if (row.state !== 'changed' || old === undefined || now === undefined || old === now) return [row];
    let same = 0;
    while (same < Math.min(old.length, now.length) && old.at(-1 - same) === now.at(-1 - same)) same++;
    // "Items[10].Cost" and "Items[20].Cost": the item ends at the first bracket that both have.
    const end = now.slice(now.length - same);
    const rest = end.slice(end.indexOf(']') + 1);
    const [from, to] = [old, now].map((name) => name.slice(0, name.length - rest.length)) as [string, string];
    const line = rest ? `${rest.replace(/^\./, '')}: ${value.after}` : value.after;
    const item = items.get(`${from} ${to}`);
    if (item) {
      item.cells[1] = { before: `${item.cells[1]!.before}\n${line}`, after: `${item.cells[1]!.after}\n${line}` };
      return [];
    }
    const added: RowDiff = { id: row.id, state: 'moved', cells: [{ before: from, after: to }, { before: line, after: line }] };
    items.set(`${from} ${to}`, added);
    return [added];
  });
}

const entriesWithId = (list: Entry[] | undefined) => list?.map((e) => ({ ...e, id: e.name }));

/** Items by ID, then by name: an item that was deleted and made again has a new ID. */
function rows<T extends { id: string; name: string }>(before: T[] | undefined, after: T[] | undefined, cells: (item: T) => string[]): [Map<string, string[]>, Map<string, string[]>] {
  const ids = new Set(before?.map((x) => x.id));
  const now = new Set(after?.map((x) => x.id));
  const names = new Map(after?.filter((x) => !ids.has(x.id)).map((x) => [x.name, x.id]));
  const old = new Map(before?.map((x) => [now.has(x.id) ? x.id : names.get(x.name) ?? x.id, cells(x)]));
  return [old, new Map(after?.map((x) => [x.id, cells(x)]))];
}

type Cells = (string | undefined)[];

function table(title: string, columns: string[], before: Map<string, Cells>, after: Map<string, Cells>, single: boolean, counts = (_column: number) => true): TableDiff {
  const out = pair(before, after).map(([id, b, a]): RowDiff => {
    const cells = columns.map((_, i) => ({ before: b?.[i], after: a?.[i] }));
    const state = single ? 'same' : !b ? 'added' : !a ? 'removed' : cells.some((c, i) => counts(i) && sameValue(c.before) !== sameValue(c.after)) ? 'changed' : 'same';
    return { id, state, cells };
  });
  const rank = (r: RowDiff) => (r.state === 'same' ? 1 : 0);
  return { title, columns: columns.map((name) => ({ name, state: 'same' })), rows: out.sort((x, y) => rank(x) - rank(y)) };
}
