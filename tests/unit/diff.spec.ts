import { expect, test } from '@playwright/test';
import { diffModels, type GraphDiff, type ModelDiff, type NodeDiff } from '../../src/diff/diff';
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
const find = (m: Model, text: string) => m.graphs.flatMap((g) => g.nodes).find((n) => n.title === text)!;

test('a file compared with itself has no change', () => {
  for (const name of ['5.2_BP_Enemy', '5.6_BP_VRPawn', '5.9_WBP_SettingEntry_Slider', '5.9_BP_Actor_Default_Variables']) {
    const d = diffModels(load(name), load(name));
    expect(d.graphs.filter((g) => g.state !== 'same' || g.links.some((l) => l.state !== 'same'))).toEqual([]);
    expect(d.tables.flatMap((t) => t.rows).filter((r) => r.state !== 'same')).toEqual([]);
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
  expect(changed[0]!.changes).toEqual([{ label: `Default of ${name}`, before: expect.anything(), after: '42.0' }]);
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
  expect(comment.graphs.flatMap((g) => g.nodes).flatMap((n) => n.changes)).toEqual([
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
    const b = m.blueprint;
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
  expect(node(graph(d, 'EventGraph'), 'Make Easy Matchmaking Params').changes).toEqual([{ label: 'Pin removed', before: 'Join Password' }]);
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
