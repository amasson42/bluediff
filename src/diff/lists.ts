// Lists in the settings of an asset: "Items[3].Cost". One item put in front of the others gives them all another number,
// and every setting after it would be a change. So the items are matched by what is in them.

import type { Row, Table } from '../model';

/** A setting, while its name is read from left to right. */
interface Line {
  row: Row;
  /** What is done, with the numbers of the other version. */
  id: string;
  name: string;
  /** What is left to read. */
  rest: string;
}
type Item = Line[];

/** Above this many pairs of items, they are matched by their number only. */
const MAX_PAIRS = 40_000;

/**
 * The same table, with the numbers that the items of its lists have in the other version.
 * An item that is not there gets an ID of its own, and keeps its number in its name.
 * With `moves`, the same item in another place gets the ID that it has there, and also keeps its number in its name.
 */
export function renumber(table: Table, other: Table | undefined, moves = false): Table {
  if (table.columns.join() !== 'Name,Value' || !other) return table;
  const lines = (t: Table): Line[] => t.rows.map((row) => ({ row, id: '', name: '', rest: row.id }));
  const done = new Map<Row, Line>();
  walk(lines(table), lines(other), done, moves);
  return {
    ...table,
    rows: table.rows.map((row) => {
      const { id, name } = done.get(row)!;
      return { id, cells: row.id === row.cells[0] ? [name, ...row.cells.slice(1)] : row.cells };
    }),
  };
}

function walk(lines: Line[], others: Line[], done: Map<Row, Line>, moves: boolean) {
  const [here, there] = [group(lines), group(others)];
  for (const line of here.single) done.set(line.row, end(line));
  for (const [list, items] of here.lists) {
    const to = there.lists.get(list) ?? new Map<number, Item>();
    const { matches, moved } = match(items, to, moves);
    for (const [number, item] of items) {
      const now = matches.get(number);
      const place = now ?? moved.get(number) ?? `${number}+`;
      const inside = item.map((l) => ({ ...l, id: `${l.id}${list}[${place}]`, name: `${l.name}${list}[${now ?? number}]` }));
      if (now === undefined) for (const line of inside) done.set(line.row, end(line));
      else walk(inside, to.get(now)!, done, moves);
    }
  }
}

const end = (l: Line): Line => ({ ...l, id: l.id + l.rest, name: l.name + l.rest, rest: '' });

/** The items of each list, by number, and the settings that are in no list. */
function group(lines: Line[]) {
  const single: Line[] = [];
  const lists = new Map<string, Map<number, Item>>();
  for (const line of lines) {
    const found = /^(.*?)\[(\d+)\]/s.exec(line.rest);
    if (!found) {
      single.push(line);
      continue;
    }
    const [all, list, number] = [found[0], found[1]!, Number(found[2])];
    const items = lists.get(list) ?? new Map<number, Item>();
    lists.set(list, items);
    items.set(number, [...(items.get(number) ?? []), { ...line, rest: line.rest.slice(all.length) }]);
  }
  return { single, lists };
}

/** Which item of `b` each item of `a` is. Those in `matches` keep their order. Those in `moved` are the very same, in another place. */
function match(a: Map<number, Item>, b: Map<number, Item>, moves: boolean): { matches: Map<number, number>; moved: Map<number, number> } {
  const out = new Map<number, number>();
  const moved = new Map<number, number>();
  const [from, to] = [[...a], [...b]].map((list) => list.map(([number, item]) => {
    const values = new Map(item.map((l) => [l.rest, l.row.cells[1]]));
    return { number, values, all: moves ? JSON.stringify([...values]) : '' };
  }));
  const same = (x: Map<string, string | undefined>, y: Map<string, string | undefined>) => {
    let count = 0;
    for (const [key, value] of x) if (y.has(key) && y.get(key) === value) count++;
    const all = Math.max(x.size, y.size);
    // Items often share most of their values: the very same item counts more than one that only looks like it.
    return count === all ? 1 : count / all / 2;
  };
  // Most items are the same at both ends.
  let [start, endA, endB] = [0, from!.length, to!.length];
  const equal = (i: number, j: number) => same(from![i]!.values, to![j]!.values) === 1;
  const join = (i: number, j: number) => out.set(from![i]!.number, to![j]!.number);
  while (start < endA && start < endB && equal(start, start)) join(start, start++);
  while (endA > start && endB > start && equal(endA - 1, endB - 1)) join(--endA, --endB);

  const [n, m] = [endA - start, endB - start];
  if (n * m > MAX_PAIRS) {
    for (let i = 0; i < Math.min(n, m); i++) join(start + i, start + i);
    return { matches: out, moved };
  }
  // An item that is still there, somewhere, is not another one with new values.
  const [restA, restB] = [from!.slice(start, endA), to!.slice(start, endB)];
  const both = new Set(moves ? restA.map((x) => x.all).filter((all) => restB.some((y) => y.all === all)) : []);
  const like = (x: (typeof restA)[number], y: (typeof restB)[number]) => {
    if (x.all !== y.all && (both.has(x.all) || both.has(y.all))) return 0;
    const alike = same(x.values, y.values);
    // When two items are swapped, the one between them is the one that stayed.
    return moves && alike === 1 && x.number === y.number ? 1.0001 : alike;
  };
  // The pairs that have the most in common, all together.
  const likeness = restA.map((x) => restB.map((y) => like(x, y)));
  const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, best[i + 1]![j + 1]! + likeness[i]![j]!);
  const pairs: [number, number][] = [];
  for (let [i, j] = [0, 0]; i < n && j < m; ) {
    if (likeness[i]![j]! > 0 && best[i]![j] === best[i + 1]![j + 1]! + likeness[i]![j]!) pairs.push([i++, j++]);
    else if (best[i]![j] === best[i + 1]![j]) i++;
    else j++;
  }
  for (const [i, j] of pairs) join(start + i, start + j);

  const left = new Set(restB.keys());
  for (const [, j] of pairs) left.delete(j);
  const gone = new Set<number>();
  restA.forEach((x, i) => {
    if (!both.has(x.all) || out.has(x.number)) return;
    const j = [...left].find((j) => restB[j]!.all === x.all);
    if (j === undefined) return;
    left.delete(j);
    gone.add(i);
    moved.set(x.number, restB[j]!.number);
  });

  // As many on both sides between two pairs, and nothing in common: the same items with other values.
  let [lastI, lastJ] = [0, 0];
  for (const [i, j] of [...pairs, [n, m] as const]) {
    const here = restA.map((_, k) => k).filter((k) => k >= lastI && k < i && !gone.has(k));
    const there = [...left].filter((k) => k >= lastJ && k < j);
    if (here.length === there.length) here.forEach((k, at) => join(start + k, start + there[at]!));
    [lastI, lastJ] = [i + 1, j + 1];
  }
  return { matches: out, moved };
}
