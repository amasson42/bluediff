// Items of the lists in the settings: which one is which, when some were added, removed or changed.

import { expect, test } from '@playwright/test';
import { diffModels } from '../../src/diff/diff';
import { conflictsOf, mergeModels } from '../../src/diff/merge';
import type { Model } from '../../src/model';
import { load } from './models';

type Item = Record<string, string>;
/** A data asset with a list. */
function asset(items: Item[], more: Item = {}): Model {
  const rows = [...items.flatMap((item, i) => Object.entries(item).map(([k, v]) => [`Items[${i}].${k}`, v])), ...Object.entries(more)];
  return { ...load('5.4_DA_Sword'), tables: [{ title: 'Settings', columns: ['Name', 'Value'], rows: rows.map(([name, value]) => ({ id: name!, cells: [name!, value!] })) }] };
}
const item = (name: string, cost = '1'): Item => ({ Name: name, Cost: cost, Weight: '5', Rare: 'false' });
const [axe, bow, cup] = [item('Axe'), item('Bow'), item('Cup')];

/** Every line that is not the same, as "changed Items[1].Cost: 1 → 7". */
function changes(before: Model, after: Model): string[] {
  const rows = diffModels(before, after).tables.find((t) => t.title === 'Settings')!.rows;
  return rows.filter((r) => r.state !== 'same').map(({ state, cells: [name, value] }) => {
    expect(state !== 'changed' || name!.before === name!.after).toBe(true);
    if (state === 'moved') return `moved ${name!.before} → ${name!.after}: ${value!.after!.replaceAll('\n', ', ')}`;
    return `${state} ${name!.after ?? name!.before}: ${[value!.before, value!.after].filter((v) => v !== undefined).join(' → ')}`;
  });
}
const names = (lines: string[]) => [...new Set(lines.map((l) => l.replace(/\..*/, '')))];

test('an item added or removed changes no other item', () => {
  expect(names(changes(asset([axe, bow]), asset([cup, axe, bow])))).toEqual(['added Items[0]']);
  expect(names(changes(asset([axe, bow]), asset([axe, cup, bow])))).toEqual(['added Items[1]']);
  expect(names(changes(asset([axe, bow, cup]), asset([bow, cup])))).toEqual(['removed Items[0]']);
  expect(names(changes(asset([axe, bow, cup]), asset([])))).toEqual(['removed Items[0]', 'removed Items[1]', 'removed Items[2]']);
  expect(names(changes(asset([]), asset([axe])))).toEqual(['added Items[0]']);
});

test('a changed item is found again after others moved it', () => {
  expect(changes(asset([axe, bow]), asset([axe, item('Bow', '7')]))).toEqual(['changed Items[1].Cost: 1 → 7']);
  expect(changes(asset([axe, bow]), asset([cup, axe, item('Bow', '7')])).filter((l) => !l.startsWith('added Items[0]'))).toEqual(['changed Items[2].Cost: 1 → 7']);
  // With nothing in common, the item in the same place.
  expect(changes(asset([{ Name: 'a' }, axe]), asset([{ Name: 'b' }, axe]))).toEqual(['changed Items[0].Name: a → b']);
});

test('an item in another place is one change, and the others did not move', () => {
  expect(changes(asset([axe, bow, cup]), asset([bow, cup, axe]))).toEqual(['moved Items[0] → Items[2]: Name: Axe, Cost: 1, Weight: 5, Rare: false']);
  expect(names(changes(asset([axe, bow]), asset([bow, axe])))).toHaveLength(1);
  // The items look like each other, and each one is still there.
  expect(changes(asset([axe, bow, cup]), asset([cup, bow, axe])).map((l) => l.split(':')[0])).toEqual(['moved Items[2] → Items[0]', 'moved Items[0] → Items[2]']);
  // Others changed or are new.
  expect(changes(asset([axe, bow, cup]), asset([item('Bow', '7'), item('Dog'), cup, axe])).map((l) => l.split(/[:.]/)[0])).toEqual(expect.arrayContaining(['changed Items[0]', 'moved Items[0] → Items[3]']));
  // A list of plain values, and one inside an item.
  const tags = (...all: string[]) => asset([{ ...axe, ...Object.fromEntries(all.map((t, i) => [`Tags[${i}]`, t])) }]);
  expect(changes(tags('a', 'b', 'c'), tags('c', 'a', 'b'))).toEqual(['moved Items[0].Tags[2] → Items[0].Tags[0]: c']);
  // The same item twice, then once: not a move.
  expect(names(changes(asset([axe, bow, axe]), asset([axe, bow])))).toEqual(['removed Items[2]']);
});

test('lists inside items, and keys of maps', () => {
  const nested = (...tags: string[]) => ({ ...axe, ...Object.fromEntries(tags.map((t, i) => [`Tags[${i}].Name`, t])) });
  expect(changes(asset([nested('x', 'y')]), asset([cup, nested('w', 'x', 'y')])).filter((l) => l.includes('Tags'))).toEqual(['added Items[1].Tags[0].Name: w']);
  expect(changes(asset([], { 'Price[key 1].Gold': '5', 'Price[key 2].Gold': '6' }), asset([], { 'Price[key 2].Gold': '6' }))).toEqual(['removed Price[key 1].Gold: 5']);
});

test('long lists stay fast', () => {
  const many = Array.from({ length: 1500 }, (_, i) => item(`Item ${i}`, String(i)));
  const pairs = [[asset(many), asset([cup, ...many])], [asset(many), asset(many.map((x) => ({ ...x, Rare: 'true' })))]] as const;
  const start = performance.now();
  for (const [before, after] of pairs) diffModels(before, after);
  expect(performance.now() - start).toBeLessThan(1000);

  expect(names(changes(...pairs[0]))).toEqual(['added Items[0]']);
  // Too many differences to match them by content.
  expect(changes(...pairs[1])).toHaveLength(1500);
});

test('two sides that work on different items', () => {
  const sides = (ours: Model, theirs: Model) => mergeModels(asset([axe, bow, cup]), ours, theirs, { ours: 'main', theirs: 'Pull request' });
  const show = (d: ReturnType<typeof sides>) => d.tables[0]!.rows.filter((r) => r.who).map((r) => `${r.who} ${r.state} ${r.cells[0]!.base ?? r.cells[0]!.ours ?? r.cells[0]!.theirs}`);

  const apart = sides(asset([bow, cup]), asset([axe, bow, item('Cup', '7')]));
  expect(conflictsOf(apart)).toEqual([]);
  expect(show(apart).sort()).toEqual(['ours removed Items[0].Cost', 'ours removed Items[0].Name', 'ours removed Items[0].Rare', 'ours removed Items[0].Weight', 'theirs changed Items[2].Cost']);

  const both = conflictsOf(sides(asset([cup, axe, item('Bow', '8'), cup]), asset([axe, item('Bow', '7'), cup])));
  expect(both.map((c) => [c.name, c.change.label, c.change.base, c.change.ours, c.change.theirs])).toEqual([['Items[1].Cost', 'Value', '1', '8', '7']]);
  // One side removed what the other changed.
  expect(conflictsOf(sides(asset([axe, cup]), asset([axe, item('Bow', '7'), cup]))).map((c) => c.name)).toEqual(['Items[1].Cost']);
  // Without a common ancestor.
  const none = mergeModels(undefined, asset([axe, bow]), asset([cup, axe, bow]), { ours: 'main', theirs: 'Pull request' });
  expect(conflictsOf(none)).toEqual([]);
});
