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
 */
export function renumber(table: Table, other: Table | undefined): Table {
  if (table.columns.join() !== 'Name,Value' || !other) return table;
  const lines = (t: Table): Line[] => t.rows.map((row) => ({ row, id: '', name: '', rest: row.id }));
  const done = new Map<Row, Line>();
  walk(lines(table), lines(other), done);
  return {
    ...table,
    rows: table.rows.map((row) => {
      const { id, name } = done.get(row)!;
      return { id, cells: row.id === row.cells[0] ? [name, ...row.cells.slice(1)] : row.cells };
    }),
  };
}

function walk(lines: Line[], others: Line[], done: Map<Row, Line>) {
  const [here, there] = [group(lines), group(others)];
  for (const line of here.single) done.set(line.row, end(line));
  for (const [list, items] of here.lists) {
    const to = there.lists.get(list) ?? new Map<number, Item>();
    const matches = match(items, to);
    for (const [number, item] of items) {
      const now = matches.get(number);
      const moved = item.map((l) => ({ ...l, id: `${l.id}${list}[${now ?? `${number}+`}]`, name: `${l.name}${list}[${now ?? number}]` }));
      if (now === undefined) for (const line of moved) done.set(line.row, end(line));
      else walk(moved, to.get(now)!, done);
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

/** Which item of `b` each item of `a` is. Items keep their order. */
function match(a: Map<number, Item>, b: Map<number, Item>): Map<number, number> {
  const out = new Map<number, number>();
  const [from, to] = [[...a], [...b]].map((list) => list.map(([number, item]) => ({ number, values: new Map(item.map((l) => [l.rest, l.row.cells[1]])) })));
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
  const between = (i1: number, i2: number, j1: number, j2: number) => {
    // As many on both sides, and nothing in common: the same items with other values.
    if (i2 - i1 === j2 - j1) for (let i = i1, j = j1; i < i2; ) join(i++, j++);
  };
  if (n * m > MAX_PAIRS) {
    for (let i = 0; i < Math.min(n, m); i++) join(start + i, start + i);
    return out;
  }
  // The pairs that have the most in common, all together.
  const likeness = Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => same(from![start + i]!.values, to![start + j]!.values)));
  const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, best[i + 1]![j + 1]! + likeness[i]![j]!);
  let [i, j, lastI, lastJ] = [0, 0, 0, 0];
  while (i < n && j < m) {
    if (likeness[i]![j]! > 0 && best[i]![j] === best[i + 1]![j + 1]! + likeness[i]![j]!) {
      between(start + lastI, start + i, start + lastJ, start + j);
      join(start + i++, start + j++);
      [lastI, lastJ] = [i, j];
    } else if (best[i]![j] === best[i + 1]![j]) i++;
    else j++;
  }
  between(start + lastI, endA, start + lastJ, endB);
  return out;
}
