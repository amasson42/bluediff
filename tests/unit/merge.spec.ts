// Conflicts that are known because they are made here, on real Blueprints, and one from three real versions of a file.

import { expect, test } from '@playwright/test';
import { renumber } from '../../src/diff/lists';
import { diffModels } from '../../src/diff/diff';
import { conflictsOf, mergeModels, type MergeDiff } from '../../src/diff/merge';
import type { Graph, Model, Node, Pin } from '../../src/model';
import { load } from './models';

const names = { ours: 'main', theirs: 'Pull request' };
type Edit = (m: Model) => void;

function merged(file: string, ours: Edit, theirs: Edit): MergeDiff {
  const [a, b] = [load(file), load(file)];
  ours(a);
  theirs(b);
  return mergeModels(load(file), a, b, names);
}
const enemy = (ours: Edit, theirs: Edit) => merged('5.2_BP_Enemy', ours, theirs);

const nodesOf = (m: Model) => m.graphs.flatMap((g) => g.nodes);
const find = (m: Model, title: string) => nodesOf(m).find((n) => n.title === title)!;
const conflicts = (d: MergeDiff) => conflictsOf(d).map(({ name, change: { label, base, ours, theirs } }) => ({ name, label, base, ours, theirs }));
/** Every marked node, as "ours changed Event BeginPlay". */
const marks = (d: MergeDiff) => d.graphs.flatMap((g) => g.nodes).filter((n) => n.who).map((n) => `${n.who} ${n.state} ${(n.after ?? n.before)!.title}`).sort();
const linkMarks = (d: MergeDiff) => d.graphs.flatMap((g) => g.links).filter((l) => l.who).map((l) => `${l.who} ${l.state}`).sort();

const graphOf = (m: Model, node: Node) => m.graphs.find((g) => g.nodes.includes(node))!;
const real = (m: Model, i = 0) => nodesOf(m).flatMap((n) => n.pins).filter((p) => p.type.category === 'real' && !p.output && !p.links?.length)[i]!;

function unlink(g: Graph, node: Node, pin: Pin) {
  for (const l of pin.links ?? []) {
    const other = g.nodes.find((n) => n.name === l.node)!.pins.find((p) => p.id === l.pin)!;
    other.links = other.links!.filter((x) => x.node !== node.name || x.pin !== pin.id);
  }
  pin.links = [];
}
function link(g: Graph, from: Node, out: Pin, to: Node, into: Pin) {
  if (out.type.category === 'exec') unlink(g, from, out);
  else unlink(g, to, into);
  (out.links ??= []).push({ node: to.name, pin: into.id });
  (into.links ??= []).push({ node: from.name, pin: out.id });
}
const execute = (n: Node) => n.pins.find((p) => p.name === 'execute')!;

/** Nodes of the event graph that something could run, besides the one that `from` already runs. */
function targets(m: Model, from: Node) {
  const now = from.pins.find((p) => p.name === 'then')!.links![0]!.node;
  return graphOf(m, from).nodes.filter((n) => n !== from && n.name !== now && n.pins.some((p) => p.name === 'execute'));
}
const rewire = (i: number): Edit => (m) => {
  const from = find(m, 'Event BeginPlay');
  const to = targets(m, from)[i]!;
  link(graphOf(m, from), from, from.pins.find((p) => p.name === 'then')!, to, execute(to));
};
const nothing: Edit = () => {};

test('the same file three times has nothing to show', () => {
  for (const name of ['5.2_BP_Enemy', '5.3_ABP_Boss', '5.4_MF_Weather', '5.5_WBP_HUD', '5.8_DT_Products', '5.9_BP_Actor_Default_Variables']) {
    const d = merged(name, nothing, nothing);
    expect(d.changed).toEqual({ ours: false, theirs: false });
    expect(conflicts(d)).toEqual([]);
    expect(marks(d)).toEqual([]);
    expect(linkMarks(d)).toEqual([]);
    expect(d.tree?.items.filter((w) => w.who || w.state !== 'same') ?? []).toEqual([]);
    expect(d.tables.flatMap((t) => t.rows).filter((r) => r.who || r.state !== 'same')).toEqual([]);
  }
});

test('one value changed in two ways is a conflict, and the same change is not', () => {
  const set = (value: string, i = 0): Edit => (m) => (real(m, i).default = value);
  const two = enemy(set('41.0'), set('43.0'));
  expect(conflicts(two)).toEqual([{ name: expect.any(String), label: expect.stringMatching(/^Default of /), base: expect.any(String), ours: '41.0', theirs: '43.0' }]);
  expect(two.graphs[0]!.who).toBe('conflict');
  const same = enemy(set('42.0'), set('42.000000'));
  expect(conflicts(same)).toEqual([]);
  expect(marks(same)).toEqual([expect.stringMatching(/^both changed /)]);
  // Each side on its own, for both sides.
  expect(marks(enemy(set('42.0'), nothing))).toEqual([expect.stringMatching(/^ours changed /)]);
  const theirs = enemy(nothing, set('42.0'));
  expect(marks(theirs)).toEqual([expect.stringMatching(/^theirs changed /)]);
  expect(theirs.changed).toEqual({ ours: false, theirs: true });
});

test('two parts of one node are not a conflict, and the single graph has both', () => {
  const d = enemy((m) => (find(m, 'Event BeginPlay').comment = 'Start'), (m) => (find(m, 'Event BeginPlay').enabledState = 'Disabled'));
  expect(conflicts(d)).toEqual([]);
  expect(marks(d)).toEqual(['both changed Event BeginPlay']);
  const node = d.graphs.flatMap((g) => g.nodes).find((n) => n.who)!;
  expect(node.after).toMatchObject({ comment: 'Start', enabledState: 'Disabled' });
  expect(node.merged.map((c) => c.who).sort()).toEqual(['ours', 'theirs']);
});

test('a link moved to two places is one conflict, on the pin that can only have one', () => {
  const d = enemy(rewire(0), rewire(1));
  const base = load('5.2_BP_Enemy');
  const from = find(base, 'Event BeginPlay');
  const [a, b] = targets(base, from);
  expect(conflicts(d)).toEqual([{ name: 'Event BeginPlay', label: expect.stringMatching(/^Link of /), base: expect.any(String), ours: expect.stringContaining(a!.title), theirs: expect.stringContaining(b!.title) }]);
  // The old link, which both removed, and the two new ones.
  expect(linkMarks(d)).toEqual(['conflict added', 'conflict added', 'conflict removed']);
  expect(linkMarks(enemy(rewire(0), rewire(0)))).toEqual(['both added', 'both removed']);
  expect(conflicts(enemy(rewire(0), rewire(0)))).toEqual([]);
  expect(linkMarks(enemy(rewire(0), nothing))).toEqual(['ours added', 'ours removed']);
});

test('a node deleted on one side is a conflict only when the other side changed it', () => {
  const title = 'Direção do movemento atual';
  const remove: Edit = (m) => {
    const g = graphOf(m, find(m, title));
    g.nodes.splice(g.nodes.indexOf(find(m, title)), 1);
  };
  expect(conflicts(enemy(remove, (m) => (find(m, title).comment = 'Direction')))).toEqual([{ name: title, label: 'Node', base: undefined, ours: 'removed', theirs: 'changed' }]);
  expect(conflicts(enemy((m) => (find(m, title).comment = 'Direction'), remove))[0]).toMatchObject({ ours: 'changed', theirs: 'removed' });
  const moved = enemy(remove, (m) => (find(m, title).x += 100));
  expect(conflicts(moved)).toEqual([]);
  expect(marks(moved)).toEqual([`ours removed ${title}`]);
  expect(marks(enemy(remove, remove))).toEqual([`both removed ${title}`]);

  // The nodes around it lose a link on one side only: they did not change on the other.
  const linked: Edit = (m) => {
    const node = find(m, 'Event BeginPlay');
    const g = graphOf(m, node);
    for (const p of node.pins) unlink(g, node, p);
    g.nodes.splice(g.nodes.indexOf(node), 1);
  };
  const alone = enemy(linked, nothing);
  expect(marks(alone)).toHaveLength(2);
  expect(conflicts(alone)).toEqual([]);
  expect(conflicts(enemy(linked, rewire(0)))).toContainEqual({ name: 'Event BeginPlay', label: 'Node', base: undefined, ours: 'removed', theirs: 'changed' });
});

test('a new value and a new link on the same pin are a conflict', () => {
  const connect: Edit = (m) => {
    const pin = real(m);
    const node = nodesOf(m).find((n) => n.pins.includes(pin))!;
    const g = graphOf(m, node);
    const from = g.nodes.find((n) => n !== node && n.pins.some((p) => p.output && p.type.category !== 'exec' && !p.hidden))!;
    link(g, from, from.pins.find((p) => p.output && p.type.category !== 'exec' && !p.hidden)!, node, pin);
  };
  const d = conflicts(enemy(connect, (m) => (real(m).default = '42.0')));
  expect(d).toEqual([{ name: expect.any(String), label: expect.stringMatching(/^Default of /), base: expect.any(String), ours: 'a link', theirs: '42.0' }]);
});

test('nodes moved by both sides are not a conflict', () => {
  const move = (by: number): Edit => (m) => (find(m, 'Event BeginPlay').x += by);
  const d = enemy(move(16), move(-32));
  expect(conflicts(d)).toEqual([]);
  expect(marks(d)).toEqual(['both moved Event BeginPlay']);
  expect(d.graphs.find((g) => g.who)!.state).toBe('moved');
});

test('pins, comments and variables with new IDs are still the same ones', () => {
  const again = (mark: string): Edit => (m) => {
    for (const n of nodesOf(m)) {
      if (n.class === 'EdGraphNode_Comment') n.id = `${mark}${n.id}`;
      for (const p of n.pins) (p.id = `${mark}${p.id}`), p.links?.forEach((l) => (l.pin = `${mark}${l.pin}`));
    }
    for (const v of m.blueprint!.variables) v.id = `${mark}${v.id}`;
  };
  const d = enemy(again('a'), again('b'));
  expect(d.changed).toEqual({ ours: false, theirs: false });
  expect(linkMarks(d)).toEqual([]);
  // And a real conflict is still found.
  const both = (mark: string, value: string): Edit => (m) => (again(mark)(m), (real(m).default = value));
  expect(conflicts(enemy(both('a', '41.0'), both('b', '43.0')))).toHaveLength(1);
});

test('the pin that one side removed and the other changed', () => {
  const d = enemy((m) => {
    const node = nodesOf(m).find((n) => n.pins.includes(real(m)))!;
    node.pins.splice(node.pins.indexOf(real(m)), 1);
  }, (m) => (real(m).default = '42.0'));
  expect(conflicts(d)).toEqual([{ name: expect.any(String), label: expect.stringMatching(/^Default of /), base: expect.any(String), ours: 'pin removed', theirs: '42.0' }]);
});

test('whole graphs: deleted and changed, added twice, or only on one side', () => {
  const drop: Edit = (m) => m.graphs.pop();
  const last = load('5.2_BP_Enemy').graphs.at(-1)!;
  const change: Edit = (m) => (m.graphs.at(-1)!.nodes[0]!.comment = 'new');
  const d = enemy(drop, change);
  expect(conflicts(d)).toEqual([{ name: last.name, label: 'Graph', base: undefined, ours: 'removed', theirs: 'changed' }]);
  expect(d.graphs[0]).toMatchObject({ name: last.name, who: 'conflict', ours: undefined });
  expect(d.graphs[0]!.theirs).toBeDefined();
  expect(enemy(drop, nothing).graphs.find((g) => g.who)).toMatchObject({ name: last.name, who: 'ours', state: 'removed' });

  const add = (id: string): Edit => (m) => m.graphs.push({ ...structuredClone(last), name: 'Fresh', nodes: structuredClone(last.nodes).map((n) => ({ ...n, id: `${id}${n.id}` })) });
  expect(conflicts(enemy(add('a'), add('b')))).toEqual([{ name: 'Fresh', label: 'Graph with the same name', base: undefined, ours: 'added', theirs: 'added' }]);
  // One branch took it from the other.
  const taken = enemy(add('a'), add('a'));
  expect(conflicts(taken)).toEqual([]);
  expect(taken.graphs.find((g) => g.name === 'Fresh')).toMatchObject({ who: 'both', state: 'added' });
  expect(enemy(nothing, add('a')).graphs.find((g) => g.name === 'Fresh')).toMatchObject({ who: 'theirs', state: 'added', ours: undefined });
});

test('variables: values, settings, and two new ones with the same name', () => {
  const variable = (edit: (v: NonNullable<Model['blueprint']>['variables'][number]) => void): Edit => (m) => edit(m.blueprint!.variables[0]!);
  const name = load('5.2_BP_Enemy').blueprint!.variables[0]!.name;
  expect(conflicts(enemy(variable((v) => (v.default = 'a')), variable((v) => (v.default = 'b'))))).toEqual([{ name, label: 'Default', base: expect.any(String), ours: 'a', theirs: 'b' }]);
  expect(conflicts(enemy(variable((v) => (v.default = 'a')), variable((v) => (v.type = 'b'))))).toEqual([]);

  // Settings are one text for each variable, but each is a thing of its own.
  const setting = (key: string, value: string) => variable((v) => v.settings.push({ name: key, value }));
  expect(conflicts(enemy(setting('Category', 'A'), setting('Tooltip', 'B')))).toEqual([]);
  expect(conflicts(enemy(setting('Category', 'A'), setting('Category', 'B')))).toMatchObject([{ name, label: 'Settings' }]);

  const add = (id: string, type: string): Edit => (m) => m.blueprint!.variables.push({ id, name: 'Fresh', type, default: '', settings: [] });
  expect(conflicts(enemy(add('1', 'bool'), add('2', 'int')))).toEqual([{ name: 'Fresh', label: 'Type', base: undefined, ours: 'bool', theirs: 'int' }]);
  expect(conflicts(enemy(add('1', 'bool'), add('2', 'bool')))).toEqual([]);

  const drop: Edit = (m) => m.blueprint!.variables.shift();
  expect(conflicts(enemy(drop, variable((v) => (v.default = 'b'))))).toEqual([{ name, label: 'Row', base: undefined, ours: 'removed', theirs: 'changed' }]);
  expect(conflicts(enemy(drop, nothing))).toEqual([]);
});

test('widgets: settings, moves and a deleted parent', () => {
  type W = NonNullable<Model['widgets']>;
  const hud = (ours: (list: W, get: (name: string) => W[number]) => void, theirs: typeof ours) => {
    const on = (edit: typeof ours): Edit => (m) => edit(m.widgets!, (name) => m.widgets!.find((w) => w.name === name)!);
    return merged('5.3_W_MainHud', on(ours), on(theirs));
  };
  const set = (value: string): Parameters<typeof hud>[0] => (_, get) => (get('CoinText').properties[0]!.value = value);
  expect(conflicts(hud(set('a'), set('b')))).toMatchObject([{ name: 'CoinText', ours: 'a', theirs: 'b' }]);

  const d = hud((_, get) => (get('CoinText').parent = get('CanvasPanel_40').id), set('b'));
  expect(conflicts(d)).toEqual([]);
  const coin = d.tree!.items.find((w) => w.after?.name === 'CoinText')!;
  expect(coin).toMatchObject({ who: 'both', state: 'changed', depth: 1 });
  expect(d.tree!.items).toHaveLength(load('5.3_W_MainHud').widgets!.length);

  const remove: Parameters<typeof hud>[0] = (list) => list.splice(list.findIndex((w) => w.name === 'CoinText'), 1);
  expect(conflicts(hud(remove, set('b')))).toEqual([{ name: 'CoinText', label: 'Widget', base: undefined, ours: 'removed', theirs: 'changed' }]);

  // Each into the other: they are in a loop, and must still be listed.
  const loop = hud((_, get) => (get('CoinHorizontalBox').parent = get('PauseButton').id), (_, get) => (get('PauseButton').parent = get('CoinHorizontalBox').id));
  expect(loop.tree!.items).toHaveLength(load('5.3_W_MainHud').widgets!.length);
});

test('data tables: cells, rows and new columns', () => {
  const rows = (edit: (t: NonNullable<Model['tables']>[number]) => void): Edit => (m) => edit(m.tables!.find((t) => t.title === 'Rows')!);
  const levels = (ours: Edit, theirs: Edit) => merged('5.7_DT_GameDifficulty', ours, theirs);
  const cell = (row: number, column: number, value: string) => rows((t) => (t.rows[row]!.cells[column] = value));
  expect(conflicts(levels(cell(1, 2, '7'), cell(1, 2, '8')))).toMatchObject([{ base: expect.any(String), ours: '7', theirs: '8' }]);
  expect(conflicts(levels(cell(1, 1, '7'), cell(1, 2, '8')))).toEqual([]);

  // A new column on one side moves the cells after it, which is no change.
  const column = rows((t) => (t.columns.splice(1, 0, 'Color'), t.rows.forEach((r) => r.cells.splice(1, 0, 'red'))));
  const d = levels(column, cell(1, 2, '8'));
  expect(conflicts(d)).toEqual([]);
  const table = d.tables.find((t) => t.title === 'Rows')!;
  expect(table.columns.filter((c) => c.state !== 'same')).toEqual([{ name: 'Color', state: 'added' }]);
  expect(table.rows.filter((r) => r.who)).toMatchObject([{ who: 'theirs', state: 'changed' }]);
});

test('without a common ancestor, only what is different is a conflict', () => {
  const [a, b] = [load('5.2_BP_Enemy'), load('5.2_BP_Enemy')];
  expect(conflicts(mergeModels(undefined, a, b, names))).toEqual([]);
  real(b).default = '42.0';
  expect(conflicts(mergeModels(undefined, a, b, names))).toEqual([{ name: expect.any(String), label: expect.stringMatching(/^Default of /), base: undefined, ours: expect.any(String), theirs: '42.0' }]);
});

test('three real versions of a public Blueprint', () => {
  const d = mergeModels(load('5.8_WBP_HomeScreen_v1'), load('5.8_WBP_HomeScreen_v3'), load('5.8_WBP_HomeScreen'), names);
  // Both cleared the name of the session, and one of them also changed another part of the same setting.
  expect(conflicts(d)).toEqual([{
    name: 'Make Easy Matchmaking Params', label: 'Default of Host', base: expect.stringContaining('"My Session"'),
    ours: expect.stringMatching(/SessionDisplayName="".*Region=Any/), theirs: expect.stringMatching(/SessionDisplayName=""(?!.*Region)/),
  }]);
  expect(marks(d)).toEqual(['both changed Make Easy Session Host Params', 'both moved Get Easy Party Members', 'conflict changed Make Easy Matchmaking Params', 'theirs changed Break Easy Party Member Info']);
});

test('real changes: one side alone, both the same, and the sides swapped', () => {
  const pairs = [
    ['5.6_WBP_Notification_v1', '5.6_WBP_Notification'], ['5.8_WBP_HomeScreen_v1', '5.8_WBP_HomeScreen'], ['5.1_ABP_Bomber', '5.2_ABP_Bomber'], ['5.5_WBP_HUD_v1', '5.5_WBP_HUD'],
    ['5.5_M_WindLeafSprite_v1', '5.5_M_WindLeafSprite'], ['5.7_MI_Bomb_Blue_v1', '5.7_MI_Bomb_Blue'], ['5.7_DT_GameDifficulty_v1', '5.7_DT_GameDifficulty'], ['5.4_DT_Weather_v1', '5.4_DT_Weather'],
    ['5.4_S_InventoryItem_v1', '5.4_S_InventoryItem'], ['5.4_E_DamageType_v1', '5.4_E_DamageType'], ['5.8_IMC_Default_v1', '5.8_IMC_Default'], ['5.5_DA_UI', '5.6_DA_UI'],
  ] as const;
  const swap = (who?: string) => (who === 'ours' ? 'theirs' : who === 'theirs' ? 'ours' : who);
  const all = (d: MergeDiff, turn = (who?: string) => who) => [
    ...d.graphs.flatMap((g) => [`graph ${g.key} ${turn(g.who)} ${g.state}`, ...g.nodes.map((n) => `${g.key} ${n.id} ${turn(n.who)} ${n.state} ${n.merged.map((c) => `${c.label} ${turn(c.who)}`).sort()}`),
      ...g.links.map((l) => `${g.key} ${l.from.node} ${l.from.pin.name} ${l.to.node} ${l.to.pin.name} ${turn(l.who)} ${l.state}`)]),
    ...(d.tree?.items ?? []).map((w) => `widget ${w.id} ${turn(w.who)} ${w.state}`),
    ...d.tables.flatMap((t) => t.rows.map((r) => `${t.title} ${r.id} ${turn(r.who)} ${r.state}`)),
  ].sort();

  for (const [before, after] of pairs) {
    const [base, now] = [() => load(before), () => load(after)];
    const two = diffModels(base(), now());
    // An item that moved in a list is removed and added here: each side may also have changed it.
    two.tables = diffModels({ ...base(), tables: base().tables?.map((t) => renumber(t, now().tables?.find((x) => x.title === t.title))) }, now(), true).tables;
    const expected = [
      ...two.graphs.flatMap((g) => g.nodes.filter((n) => n.state !== 'same').map((n) => `${n.state} ${(n.before ?? n.after)!.title}`)),
      ...two.graphs.flatMap((g) => g.links.filter((l) => l.state !== 'same').map((l) => `link ${l.state} ${l.from.pin.name}`)),
      ...(two.tree?.items ?? []).filter((w) => w.state !== 'same').map((w) => `widget ${w.state} ${(w.before ?? w.after)!.name}`),
      ...two.tables.flatMap((t) => t.rows.filter((r) => r.state !== 'same').map((r) => `${t.title} ${r.state} ${r.cells[0]!.before ?? r.cells[0]!.after}`)),
    ].sort();
    expect(expected, after).not.toEqual([]);
    for (const [ours, theirs, who] of [[now(), base(), 'ours'], [base(), now(), 'theirs'], [now(), now(), 'both']] as const) {
      const d = mergeModels(base(), ours, theirs, names);
      expect(conflicts(d), `${after}, ${who}`).toEqual([]);
      const found = [
        ...d.graphs.flatMap((g) => g.nodes.filter((n) => n.who === who).map((n) => `${n.state} ${(n.before ?? n.after)!.title}`)),
        ...d.graphs.flatMap((g) => g.links.filter((l) => l.who === who).map((l) => `link ${l.state} ${l.from.pin.name}`)),
        ...(d.tree?.items ?? []).filter((w) => w.who === who).map((w) => `widget ${w.state} ${(w.before ?? w.after)!.name}`),
        ...d.tables.flatMap((t) => t.rows.filter((r) => r.who === who).map((r) => `${t.title} ${r.state} ${r.cells[0]!.base ?? r.cells[0]!.theirs ?? r.cells[0]!.ours}`)),
      ].sort();
      expect(found, `${after}, ${who}`).toEqual(expected);
    }
  }
  // The newer version as the common ancestor makes many conflicts, in both directions the same.
  for (const [a, b, c] of [['5.6_WBP_Notification', '5.6_WBP_Notification_v1', '5.6_WBP_Notification'], ['5.8_WBP_HomeScreen_v2', '5.8_WBP_HomeScreen_v1', '5.8_WBP_HomeScreen'], ['5.8_WBP_HomeScreen', '5.8_WBP_HomeScreen_v1', '5.8_WBP_HomeScreen_v3']] as const) {
    const [one, other] = [mergeModels(load(a), load(b), load(c), names), mergeModels(load(a), load(c), load(b), names)];
    expect(all(other, swap)).toEqual(all(one));
  }
});
