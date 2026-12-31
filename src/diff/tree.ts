// Compares the widgets of a UI widget: one tree with those of both versions.

import type { Entry, Widget } from '../model';
import { diffEntries, type Change, type State } from './diff';

export interface TreeDiff {
  /** What the items are: "Widgets", "States". */
  title: string;
  /** Each one after its parent. A removed widget is where it was. */
  items: TreeItem[];
}

export interface TreeItem {
  id: string;
  state: State;
  /** Also true for a changed widget that has another parent, or another place among the widgets next to it. */
  moved: boolean;
  depth: number;
  before?: Widget;
  after?: Widget;
  changes: Change[];
}

export function diffWidgets(before: Widget[] | undefined, after: Widget[] | undefined, single: boolean, title = 'Widgets'): TreeDiff | undefined {
  if (!before?.length && !after?.length) return undefined;
  const now = after ?? [];
  const old = sameIds(before ?? [], now);
  const oldById = new Map(old.map((w) => [w.id, w]));
  const nowById = new Map(now.map((w) => [w.id, w]));
  const oldChildren = children(old);
  const nowChildren = children(now);

  const items: TreeItem[] = [];
  const seen = new Set<string>();
  const add = (parent: string, depth: number) => {
    const here = nowChildren.get(parent) ?? [];
    const kept = inOrder(oldChildren.get(parent) ?? [], here);
    for (const id of merge(oldChildren.get(parent) ?? [], here, nowById)) {
      // A damaged file could hold a loop.
      if (seen.has(id)) continue;
      seen.add(id);
      const [b, a] = [oldById.get(id), nowById.get(id)];
      const item: TreeItem = { id, state: 'same', moved: false, depth, before: b, after: a, changes: [] };
      if (!single && b && a) {
        item.moved = b.parent !== a.parent || !kept.has(id);
        item.changes = changesOf(b, a);
        if (b.parent !== a.parent) item.changes.push({ key: 'parent', label: 'Parent', before: oldById.get(b.parent)?.name ?? 'none', after: nowById.get(a.parent)?.name ?? 'none' });
        const onlyMoved = item.changes.every((c) => c.key === 'parent');
        item.state = onlyMoved ? (item.moved ? 'moved' : 'same') : 'changed';
      } else if (!single) item.state = a ? 'added' : 'removed';
      items.push(item);
      add(id, depth + 1);
    }
  };
  add('', 0);
  return { title, items };
}

/** Gives the old widgets the IDs of the new ones. Only names can be compared when one of the engines does not store IDs. */
export function sameIds(before: Widget[], after: Widget[]): Widget[] {
  const ids = new Set(before.map((w) => w.id));
  const now = new Set(after.map((w) => w.id));
  const names = new Map(after.filter((w) => !ids.has(w.id)).map((w) => [w.name, w.id]));
  const newId = new Map(before.map((w) => {
    const same = now.has(w.id) ? undefined : names.get(w.name);
    // Tasks can have the same name: each new one is only for one old one.
    if (same) names.delete(w.name);
    return [w.id, same ?? w.id];
  }));
  return before.map((w) => ({ ...w, id: newId.get(w.id)!, parent: newId.get(w.parent) ?? w.parent }));
}

export function children(widgets: Widget[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const w of widgets) out.set(w.parent, [...(out.get(w.parent) ?? []), w.id]);
  return out;
}

/** The new children, with each removed one after the widget it was after. Those that are now somewhere else are not here. */
export function merge(before: string[], after: string[], now: { has(id: string): boolean }): string[] {
  const out = [...after];
  before.forEach((id, i) => {
    if (now.has(id)) return;
    let previous = i - 1;
    while (previous >= 0 && !out.includes(before[previous]!)) previous--;
    out.splice(previous < 0 ? 0 : out.indexOf(before[previous]!) + 1, 0, id);
  });
  return out;
}

/** The widgets that kept their order: the longest list that is in both. When one widget moves, the others did not. */
function inOrder(before: string[], after: string[]): Set<string> {
  const place = new Map(before.map((id, i) => [id, i]));
  const common = after.filter((id) => place.has(id));
  let best: string[] = [];
  const upTo: string[][] = [];
  common.forEach((id, i) => {
    let longest: string[] = [];
    for (let j = 0; j < i; j++) if (place.get(common[j]!)! < place.get(id)! && upTo[j]!.length > longest.length) longest = upTo[j]!;
    upTo.push([...longest, id]);
    if (upTo[i]!.length > best.length) best = upTo[i]!;
  });
  return new Set(best);
}

function changesOf(before: Widget, after: Widget): Change[] {
  const about = (w: Widget): Entry[] => [{ name: 'Name', value: w.name }, { name: 'Class', value: w.class }];
  const out = diffEntries(about(before), about(after)).map((c) => ({ ...c, key: `own ${c.key}` }));
  if (before.place !== after.place && before.parent === after.parent) out.push({ key: 'slot', label: 'Slot', before: before.place, after: after.place });
  // Another kind of slot has other settings: they all change, and the new parent already says why.
  if (before.place === after.place) out.push(...diffEntries(before.slot, after.slot).map((c) => ({ ...c, key: `slot ${c.key}`, label: `Slot, ${c.label}` })));
  out.push(...diffEntries(before.properties, after.properties));
  return out;
}
