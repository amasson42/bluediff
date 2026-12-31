import { expect, test } from '@playwright/test';
import { diffModels, type Change, type GraphDiff, type ModelDiff, type NodeDiff } from '../../src/diff/diff';
import { readable } from '../../src/diff/names';
import type { Model } from '../../src/model';
import { load } from './models';

const title = (n: NodeDiff) => (n.after ?? n.before)!.title;
const graph = (d: ModelDiff, name: string) => d.graphs.find((g) => g.name === name)!;
const node = (g: GraphDiff, name: string) => g.nodes.find((n) => title(n) === name)!;
const states = (g: GraphDiff) => g.nodes.filter((n) => n.state !== 'same').map((n) => `${n.state} ${title(n)}`).sort();
const rows = (d: ModelDiff, name: string) => (d.tables.find((t) => t.title === name)?.rows ?? []).filter((r) => r.state !== 'same');

/** The Enemy test Blueprint before and after `edit`, which is the only difference. */
function edited(edit: (m: Model) => void): ModelDiff {
  const after = load('5.2_BP_Enemy');
  edit(after);
  return diffModels(load('5.2_BP_Enemy'), after);
}
/** What people read of each change. */
const lines = (changes: Change[]) => changes.map(({ key: _, ...line }) => line);
const find = (m: Model, text: string) => m.graphs.flatMap((g) => g.nodes).find((n) => n.title === text)!;

test('a file compared with itself has no change', () => {
  for (const name of ['5.2_BP_Enemy', '5.6_BP_VRPawn', '5.9_WBP_SettingEntry_Slider', '5.9_BP_Actor_Default_Variables', '5.3_ABP_Boss', '5.4_MF_Weather', '5.5_WBP_HUD', '5.8_M_Decal', '5.8_DT_Products', '5.0_JapaneseMapleLeafCurveBase', '5.4_CT_Damage', '5.4_DA_Sword', '5.4_S_InventoryItem', '5.4_E_DamageType', '5.9_DA_Settings_Audio']) {
    const d = diffModels(load(name), load(name));
    expect(d.graphs.filter((g) => g.state !== 'same' || g.links.some((l) => l.state !== 'same'))).toEqual([]);
    expect(d.graphs.flatMap((g) => g.nodes).filter((n) => n.insideChanged)).toEqual([]);
    expect(d.tables.flatMap((t) => t.rows).filter((r) => r.state !== 'same')).toEqual([]);
    expect(d.tree?.items.filter((w) => w.state !== 'same') ?? []).toEqual([]);
  }
});

test('finds a moved node, and only that', () => {
  const d = edited((m) => (find(m, 'Event BeginPlay').x += 16));
  expect(d.graphs.flatMap(states)).toEqual(['moved Event BeginPlay']);
  expect(graph(d, 'EventGraph').state).toBe('moved');
});

test('finds a changed default value', () => {
  let name = '';
  const d = edited((m) => {
    const pin = m.graphs.flatMap((g) => g.nodes).flatMap((n) => n.pins).find((p) => p.default === '0.5' || p.type.category === 'real')!;
    name = pin.label ?? readable(pin.name);
    pin.default = '42.0';
  });
  const changed = d.graphs.flatMap((g) => g.nodes).filter((n) => n.state !== 'same');
  expect(changed).toHaveLength(1);
  expect(lines(changed[0]!.changes)).toEqual([{ label: `Default of ${name}`, before: expect.anything(), after: '42.0' }]);
});

test('finds a removed link, a removed node and a new comment text', () => {
  const link = edited((m) => {
    const from = find(m, 'Event BeginPlay');
    const pin = from.pins.find((p) => p.links?.length)!;
    const [other] = pin.links!.splice(0, 1);
    const target = m.graphs[0]!.nodes.find((n) => n.name === other!.node)!.pins.find((p) => p.id === other!.pin)!;
    target.links = target.links!.filter((l) => l.node !== from.name);
  });
  expect(graph(link, 'EventGraph').links.filter((l) => l.state !== 'same').map((l) => l.state)).toEqual(['removed']);
  expect(node(graph(link, 'EventGraph'), 'Event BeginPlay').state).toBe('changed');
  expect(link.graphs.flatMap(states)).toHaveLength(2);

  const gone = edited((m) => m.graphs[0]!.nodes.splice(m.graphs[0]!.nodes.indexOf(find(m, 'Direção do movemento atual')), 1));
  expect(gone.graphs.flatMap(states)).toEqual(['removed Direção do movemento atual']);

  const comment = edited((m) => (find(m, 'Direção do movemento atual').comment = 'Direction'));
  expect(lines(comment.graphs.flatMap((g) => g.nodes).flatMap((n) => n.changes))).toEqual([
    { label: 'Comment', before: 'Direção do movemento atual', after: 'Direction' },
  ]);
});

test('pins with new IDs, and comments made again, are not changes', () => {
  const d = edited((m) => {
    for (const g of m.graphs) {
      for (const n of g.nodes) {
        if (n.class === 'EdGraphNode_Comment') n.id = `new ${n.id}`;
        for (const p of n.pins) {
          p.id = `new ${p.id}`;
          p.links?.forEach((l) => (l.pin = `new ${l.pin}`));
        }
      }
    }
  });
  // Two pins of one node can share a name and a side: only then is a new ID ambiguous.
  expect(d.graphs.flatMap(states)).toEqual([]);
  expect(d.graphs.flatMap((g) => g.links).filter((l) => l.state !== 'same')).toEqual([]);
});

test('a graph that a script made again: a node is the closest one of its kind', () => {
  const before = load('5.0_MS_Explosion');
  const after = structuredClone(before);
  const graph = after.graphs[0]!;
  const id = new Map(graph.nodes.map((n) => [n.name, `new ${n.name}`]));
  for (const n of graph.nodes) {
    n.id = n.name = id.get(n.name)!;
    for (const p of n.pins) for (const l of p.links ?? []) l.node = id.get(l.node)!;
  }
  const same = diffModels(before, after).graphs[0]!;
  expect(same.state).toBe('same');
  expect(same.links.length).toBeGreaterThan(3);

  // One is gone, and another one takes its old name.
  const player = graph.nodes.find((n) => n.title === 'Wave Player')!;
  const old = before.graphs[0]!.nodes.find((n) => n.title === 'Wave Player')!;
  graph.nodes.splice(graph.nodes.indexOf(player), 1);
  const states = diffModels(before, after).graphs[0]!;
  expect(states.nodes.filter((n) => n.state === 'removed').map((n) => n.before!.title)).toEqual([old.title]);
  expect(states.links.every((l) => l.state === 'removed')).toBe(true);
});

test('finds added and removed graphs, and puts changed ones first', () => {
  const after = load('5.2_BP_Enemy');
  const removed = after.graphs.pop()!;
  const last = after.graphs.at(-1)!;
  last.nodes[0]!.comment = 'new';
  const d = diffModels(load('5.2_BP_Enemy'), after);
  expect(d.graphs[0]!.name).toBe(last.name);
  expect(d.graphs[1]).toMatchObject({ name: removed.name, state: 'removed' });
  expect(d.graphs[1]!.nodes.every((n) => n.state === 'removed')).toBe(true);
});

test('compares variables, components, defaults and the parent class', () => {
  const d = edited((m) => {
    const b = m.blueprint!;
    b.parent = '/Script/Engine.Pawn';
    b.variables[0]!.default = 'other';
    b.variables.push({ id: 'X', name: 'Fresh', type: 'bool', default: 'true', settings: [] });
    b.variables[1]!.id = 'made again';
    b.components.pop();
  });
  expect(rows(d, 'Class')).toHaveLength(1);
  expect(rows(d, 'Variables').map((r) => r.state).sort()).toEqual(['added', 'changed']);
  expect(rows(d, 'Components').map((r) => r.state)).toEqual(['removed']);
});

test('one version alone has no change', () => {
  for (const d of [diffModels(undefined, load('5.2_BP_Enemy')), diffModels(load('5.2_BP_Enemy'), undefined)]) {
    expect(d.single).toBe(true);
    expect(d.graphs.flatMap((g) => g.nodes)).toHaveLength(109);
    expect(d.graphs.flatMap(states)).toEqual([]);
  }
});

// Real commits of public projects. The names in quotes are their commit messages.

test('"improve notification: rotation when screen is full"', () => {
  const d = diffModels(load('5.6_WBP_Notification_v1'), load('5.6_WBP_Notification'));
  const data = graph(d, 'SetNewData');
  expect(states(data).filter((s) => !s.startsWith('moved'))).toEqual([
    'added Reroute', 'added Reroute', 'added Set Priority Level', 'changed Set Displayed Time', 'changed Set New Data',
  ]);
  expect(data.links.filter((l) => l.state === 'added')).toHaveLength(4);
  const [reference] = node(graph(d, 'AddTime'), 'Get Max Time').changes;
  expect(reference!.label).toBe('Variable Reference');
  expect(reference!.before).toContain('MaxTimeToShow');
  expect(rows(d, 'Variables').filter((r) => r.state === 'added').map((r) => r.cells[0]!.after)).toContain('Priority level');
});

test('"stop sending a password from matchmaking"', () => {
  const d = diffModels(load('5.8_WBP_HomeScreen_v1'), load('5.8_WBP_HomeScreen_v2'));
  // The project makes its comment boxes again each time: they must not hide the real change.
  expect(d.graphs.flatMap((g) => g.nodes).filter((n) => n.state === 'added' || n.state === 'removed')).toEqual([]);
  expect(lines(node(graph(d, 'EventGraph'), 'Make Easy Matchmaking Params').changes)).toEqual([{ label: 'Pin removed', before: 'Join Password' }]);
});

test('"lay out the example widget graphs with the corrected node heights"', () => {
  const d = diffModels(load('5.8_WBP_HomeScreen_v2'), load('5.8_WBP_HomeScreen_v3'));
  expect(d.graphs.flatMap((g) => g.links).filter((l) => l.state !== 'same')).toEqual([]);
  expect(d.graphs.flatMap(states)).toEqual([
    'changed Make Easy Matchmaking Params', 'changed Make Easy Session Host Params', expect.stringMatching(/^moved /),
  ]);
});

test('the same number written differently is not a change', () => {
  const set = (value: string) => (m: Model) => (m.graphs.flatMap((g) => g.nodes).flatMap((n) => n.pins).find((p) => p.type.category === 'real')!.default = value);
  const [before, after] = [load('5.2_BP_Enemy'), load('5.2_BP_Enemy')];
  set('1.0')(before);
  set('1.000000')(after);
  expect(diffModels(before, after).graphs.flatMap(states)).toEqual([]);
});

// --- Other kinds of assets ---

const widgets = (d: ModelDiff) => d.tree!.items.filter((w) => w.state !== 'same').map((w) => `${w.state} ${(w.after ?? w.before)!.name}`);

function hud(edit: (list: NonNullable<Model['widgets']>, find: (name: string) => NonNullable<Model['widgets']>[number]) => void): ModelDiff {
  const after = load('5.3_W_MainHud');
  edit(after.widgets!, (name) => after.widgets!.find((w) => w.name === name)!);
  return diffModels(load('5.3_W_MainHud'), after);
}

test('widgets: a new name, a new setting and a new place are changes of the same widget', () => {
  const renamed = hud((_, find) => (find('CoinText').name = 'Coins'));
  expect(widgets(renamed)).toEqual(['changed Coins']);
  expect(lines(renamed.tree!.items.find((w) => w.state === 'changed')!.changes)).toEqual([{ label: 'Name', before: 'CoinText', after: 'Coins' }]);

  const set = hud((_, find) => (find('CoinText').properties[0]!.value = 'other'));
  expect(widgets(set)).toEqual(['changed CoinText']);

  // Only the widget that moved is marked, not all those after it.
  const order = hud((list) => list.splice(1, 0, ...list.splice(list.findIndex((w) => w.name === 'PauseButton'), 1)));
  expect(widgets(order)).toEqual(['moved PauseButton']);
  const parent = hud((_, find) => (find('CoinText').parent = find('CanvasPanel_40').id));
  expect(widgets(parent)).toEqual(['moved CoinText']);
  expect(lines(parent.tree!.items.find((w) => w.state === 'moved')!.changes)).toEqual([{ label: 'Parent', before: 'CoinHorizontalBox', after: 'CanvasPanel_40' }]);
});

test('widgets: a removed one stays where it was, and engines without IDs are compared by name', () => {
  const d = hud((list) => list.splice(list.findIndex((w) => w.name === 'CoinImage'), 1));
  expect(widgets(d)).toEqual(['removed CoinImage']);
  const names = d.tree!.items.map((w) => (w.after ?? w.before)!.name);
  expect(names.indexOf('CoinImage')).toBe(names.indexOf('CoinText') - 1);

  const byName = hud((list) => {
    const ids = new Map(list.map((w) => [w.id, w.name]));
    for (const w of list) (w.id = w.name), (w.parent = ids.get(w.parent) ?? '');
  });
  expect(widgets(byName)).toEqual([]);
});

test('tables: a new column is one change, not one in each row', () => {
  const after = load('5.7_DT_GameDifficulty');
  const rowsOf = after.tables!.find((t) => t.title === 'Rows')!;
  rowsOf.columns.splice(1, 0, 'Color');
  for (const r of rowsOf.rows) r.cells.splice(1, 0, 'red');
  const d = diffModels(load('5.7_DT_GameDifficulty'), after);
  const table = d.tables.find((t) => t.title === 'Rows')!;
  expect(table.columns.filter((c) => c.state !== 'same')).toEqual([{ name: 'Color', state: 'added' }]);
  expect(rows(d, 'Rows')).toEqual([]);

  rowsOf.rows[1]!.cells[3] = '7';
  expect(rows(diffModels(load('5.7_DT_GameDifficulty'), after), 'Rows').map((r) => [r.state, r.cells[3]])).toEqual([['changed', { before: '1', after: '7' }]]);
});

test('a change inside a state is shown on all the nodes that lead to it', () => {
  const after = load('5.3_ABP_Boss');
  const rule = after.graphs.find((g) => g.kind === 'transition')!;
  rule.nodes[0]!.comment = 'new';
  const d = diffModels(load('5.3_ABP_Boss'), after);
  expect(d.graphs.filter((g) => g.state !== 'same').map((g) => [g.name, g.inside])).toEqual([['Transition', 'BS_BossMovement to Ultimate_Roar']]);
  expect(d.graphs.flatMap((g) => g.nodes).filter((n) => n.insideChanged).map(title).sort()).toEqual(['BS_BossMovement to Ultimate_Roar', 'Main State Machine']);
});

test('animation: a new layer in a real project', () => {
  const d = diffModels(load('5.1_ABP_Bomber'), load('5.2_ABP_Bomber'));
  expect(states(graph(d, 'AnimGraph'))).toEqual([
    'added MainLayer', "added Save cached pose 'MovePose'", "added Use cached pose 'MovePose'", 'changed Idle_Run', 'changed Output Pose',
  ]);
  expect(graph(d, 'MainLayer').state).toBe('added');
  expect(rows(d, 'Class').map((r) => r.cells[1]!.after)).toEqual(['/Game/Bomber/SkeletalMeshes/Animations/ALI_FullBody.ALI_FullBody_C']);
});

test('widgets: removed power-ups in a real project', () => {
  const d = diffModels(load('5.5_WBP_HUD_v1'), load('5.5_WBP_HUD'));
  expect(widgets(d).filter((w) => w.startsWith('removed PowerUp'))).toHaveLength(18);
  expect(rows(d, 'View bindings').map((r) => [r.state, r.cells[0]!.before])).toEqual([
    ['removed', 'PowerUp_Fire_Percent.Value'], ['removed', 'PowerUp_Bomb_Percent.Value'], ['removed', 'PowerUp_Skate_Percent.Value'],
  ]);
  const button = d.tree!.items.find((w) => w.after?.name === 'RestartButton')!;
  expect(lines(button.changes)).toContainEqual({ label: 'Widget Style, Hovered, Image Size', before: '(X=512.0, Y=512.0)', after: '(X=100.0, Y=95.0)' });
});

test('material instances and data tables in a real project', () => {
  const blue = diffModels(load('5.7_MI_Bomb_Blue_v1'), load('5.7_MI_Bomb_Blue'));
  expect(rows(blue, 'Parameters').map((r) => `${r.state} ${r.cells[0]!.before}`)).toEqual(['removed Bottom Roughness_01', 'removed Bottom Roughness_02', 'removed Metallic', 'removed Flake Color Alpha']);
  const levels = diffModels(load('5.7_DT_GameDifficulty_v1'), load('5.7_DT_GameDifficulty'));
  expect(rows(levels, 'Rows').map((r) => `${r.state} ${r.cells[0]!.before}`)).toEqual(['removed Vanila']);
  // The columns of this structure were put in another order, which is not a change.
  const weather = diffModels(load('5.4_DT_Weather_v1'), load('5.4_DT_Weather'));
  expect(rows(weather, 'Rows').map((r) => [r.state, r.cells[0]!.after])).toEqual([['changed', 'Clear']]);
});

test('structures, enumerations and data assets in real projects', () => {
  const show = (d: ModelDiff, name: string) => rows(d, name).map((r) => `${r.state} ${r.cells.filter((c, i) => !i || c.before !== c.after).map((c) => (c.before === c.after ? c.after : [c.before, c.after].filter((v) => v !== undefined).join(' → '))).join(': ')}`);
  // The new name of a field is a change of that field.
  expect(show(diffModels(load('5.4_S_InventoryItem_v1'), load('5.4_S_InventoryItem')), 'Fields')).toEqual([
    'changed Inventory Item Quantity: 0 → 1', 'changed Inventory Item Level: 0 → 1', 'changed Inventory Item Enhance → Inventory Item XP', 'added Inventory Item Rank: int: 1: ',
  ]);
  expect(show(diffModels(load('5.4_E_DamageType_v1'), load('5.4_E_DamageType')), 'Values')).toEqual(['changed Magical → Elemental']);
  // Another key for the same action, with an object of its own.
  const keys = show(diffModels(load('5.8_IMC_Default_v1'), load('5.8_IMC_Default')), 'Settings');
  expect(keys).toContain('added DefaultKeyMappings.Mappings[12].Key.KeyName: Mouse2D');
  expect(keys.every((k) => k.startsWith('added DefaultKeyMappings.Mappings[12].'))).toBe(true);
  // One widget of the list went from the second place to the last: the others are not changed.
  const ui = show(diffModels(load('5.5_DA_UI'), load('5.6_DA_UI')), 'Settings');
  expect([...new Set(ui.map((l) => l.replace(/\..*/, '')))]).toEqual(['added AllWidgetData[5]', 'removed AllWidgetData[1]']);
});
