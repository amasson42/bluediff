// Compares two versions of a Blueprint. Works on the model only: nothing here knows about the page.

import type { Component, Entry, Graph, Model, Node, Pin, Variable } from '../model';

export type State = 'added' | 'removed' | 'changed' | 'moved' | 'same';

export interface ModelDiff {
  /** True when there is only one version to show, for an added or deleted file. Every state is then `same`. */
  single: boolean;
  before?: Model;
  after?: Model;
  /** Changed ones first. */
  graphs: GraphDiff[];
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
}

export interface PinDiff {
  state: 'added' | 'removed' | 'changed' | 'same';
  before?: Pin;
  after?: Pin;
}

/** One line for people: "label: before → after". */
export interface Change {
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
  from: LinkEnd;
  to: LinkEnd;
}

export interface TableDiff {
  title: string;
  columns: string[];
  rows: RowDiff[];
}

export interface RowDiff {
  state: 'added' | 'removed' | 'changed' | 'same';
  cells: { before?: string; after?: string }[];
}

/** Editor state that says nothing about what the Blueprint does. */
const IGNORED = new Set([
  'AdvancedPinDisplay',
  'ErrorMsg',
  'ErrorType',
  'NodeUpgradeMessage',
  'ShowPinForProperties', // The pins themselves are compared.
  'bCommentBubblePinned',
  'bCommentBubbleVisible',
  'bHasCompilerMessage',
  'bMadeAfterOverridePinRemoval',
]);

export function diffModels(before: Model | undefined, after: Model | undefined): ModelDiff {
  const single = !before || !after;
  const old = single ? undefined : before;
  const now = after ?? before;
  if (!now) throw new Error('There is nothing to compare.');

  const graphs = pair(graphKeys(old), graphKeys(now)).map(([key, b, a]) => diffGraph(key, b, a, single, old, now));
  const rank = (g: GraphDiff) => ['changed', 'added', 'removed', 'moved', 'same'].indexOf(g.state);
  // `sort` keeps the order of equal items.
  graphs.sort((x, y) => rank(x) - rank(y));
  return { single, before, after, graphs, tables: tables(old, now, single) };
}

/** Graphs by name. A nested graph is only unique inside its node, and some names repeat. */
function graphKeys(model: Model | undefined): Map<string, Graph> {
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
function pair<T>(before: Map<string, T>, after: Map<string, T>): [string, T | undefined, T | undefined][] {
  const out: [string, T | undefined, T | undefined][] = [...after].map(([key, a]) => [key, before.get(key), a]);
  for (const [key, b] of before) if (!after.has(key)) out.push([key, b, undefined]);
  return out;
}

const byId = <T extends { id: string }>(list: T[] | undefined) => new Map((list ?? []).map((x) => [x.id, x]));

function diffGraph(key: string, before: Graph | undefined, after: Graph | undefined, single: boolean, old: Model | undefined, now: Model): GraphDiff {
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
function pairNodes(before: Graph | undefined, after: Graph | undefined) {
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

function diffNode(id: string, before: Node | undefined, after: Node | undefined, single: boolean, linksChanged: boolean): NodeDiff {
  const pins = diffPins(before, after, single);
  if (single || !before || !after) {
    return { id, state: single ? 'same' : after ? 'added' : 'removed', moved: false, before, after, pins, changes: [] };
  }
  const changes: Change[] = [];
  const compare = (label: string, b = '', a = '') => {
    if (b !== a) changes.push({ label, before: b, after: a });
  };
  compare('Comment', before.comment, after.comment);
  compare('State', before.enabledState || 'Enabled', after.enabledState || 'Enabled');
  compare('Class', before.class, after.class);
  for (const [name, b, a] of pair(entryMap(before.properties), entryMap(after.properties))) compare(readable(name), b, a);
  // The title comes from the settings: only say it when nothing else explains the new title.
  if (!changes.length) compare('Title', before.title, after.title);
  for (const pin of pins) changes.push(...pinChanges(pin));

  const moved = before.x !== after.x || before.y !== after.y || before.width !== after.width || before.height !== after.height;
  const state = changes.length || linksChanged ? 'changed' : moved ? 'moved' : 'same';
  return { id, state, moved, before, after, pins, changes };
}

function entryMap(entries: Entry[]): Map<string, string> {
  return new Map(entries.filter((e) => !IGNORED.has(e.name)).map((e) => [e.name, e.value]));
}

/** Pins by ID, then by name and side: the editor sometimes gives a pin a new ID. */
function matchPins(before: Pin[], after: Pin[]): Map<Pin, Pin> {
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
  if (!before || !after) return [{ label: `${pin.hidden ? 'Hidden pin' : 'Pin'} ${after ? 'added' : 'removed'}`, [after ? 'after' : 'before']: name }];

  const hidden = before.hidden && after.hidden;
  const out: Change[] = [];
  const compare = (label: string, b = '', a = '') => {
    if (b !== a) out.push({ label, before: b, after: a });
  };
  if (sameValue(before.default) !== sameValue(after.default)) compare(`Default of ${name}`, before.default, after.default);
  if (!hidden) {
    compare(`Name of ${name}`, pinName(before), pinName(after));
    compare(`Type of ${name}`, before.type.display, after.type.display);
    if (!!before.hidden !== !!after.hidden) out.push({ label: after.hidden ? 'Pin removed' : 'Pin added', [after.hidden ? 'before' : 'after']: name });
  }
  return out;
}

/** Engine versions write numbers differently: 1.0 and 1.000000 are the same value. */
export function sameValue(value = ''): string {
  return /^-?\d+\.\d+$/.test(value) ? String(Number(value)) : value;
}

export function pinName(pin: Pin): string {
  return pin.label || pin.name;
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

function tables(before: Model | undefined, after: Model, single: boolean): TableDiff[] {
  const b = before?.blueprint;
  const a = after.blueprint;
  const text = (list: Entry[]) => list.map((e) => `${e.name} = ${e.value}`);
  const about = (x: Model['blueprint'] | undefined): Map<string, string[]> =>
    new Map(x ? [['parent', ['Parent class', x.parent]], ['interfaces', ['Interfaces', x.interfaces.join('\n')]]] : []);
  const variable = (v: Variable) => [v.name, v.type, v.default, text(v.settings).join('\n')];
  const component = (c: Component) => [c.name, c.class, c.parent, text(c.properties).join('\n')];

  const out: TableDiff[] = [
    table('Class', ['', 'Value'], about(b), about(a), single),
    table('Variables', ['Name', 'Type', 'Default', 'Settings'], ...rows(b?.variables, a.variables, variable), single),
    table('Components', ['Name', 'Class', 'Attached to', 'Settings'], ...rows(b?.components, a.components, component), single),
    table('Class defaults', ['Name', 'Value'], ...rows(entriesWithId(b?.defaults), entriesWithId(a.defaults), (e) => [e.name, e.value]), single),
  ];
  return out.filter((t) => t.rows.length);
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

function table(title: string, columns: string[], before: Map<string, string[]>, after: Map<string, string[]>, single: boolean): TableDiff {
  const out = pair(before, after).map(([, b, a]): RowDiff => {
    const cells = columns.map((_, i) => ({ before: b?.[i], after: a?.[i] }));
    const state = single ? 'same' : !b ? 'added' : !a ? 'removed' : cells.some((c) => c.before !== c.after) ? 'changed' : 'same';
    return { state, cells };
  });
  const rank = (r: RowDiff) => (r.state === 'same' ? 1 : 0);
  return { title, columns, rows: out.sort((x, y) => rank(x) - rank(y)) };
}

/** "bIsPureFunc" becomes "Is Pure Func". */
export function readable(name: string): string {
  return name.replace(/^b(?=[A-Z])/, '').replace(/([a-z0-9])(?=[A-Z])/g, '$1 ');
}
