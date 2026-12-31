// Finds a text in everything that the viewer shows: nodes with their pins and settings, widgets, and rows of tables.

import { pinName, type GraphDiff } from '../diff/diff';
import { graphName } from '../diff/summary';
import type { TreeDiff } from '../diff/tree';
import type { Entry, Node, Widget } from '../model';

/** Both for two versions of a file and for three. */
interface Table {
  title: string;
  columns: { name: string }[];
  rows: { id: string; cells: object[] }[];
}

interface Place<T> {
  target: T;
  /** The node, widget or row. */
  id: string;
  name: string;
  /** The graph, tree or table. */
  where: string;
  texts: string[];
}

export interface Hit<T> extends Place<T> {
  /** The text that was found, when it is not in the name. */
  text?: string;
}

/** Spaces do not count: "set actor" also finds "SetActorLocation". */
const plain = (text: string) => text.toLowerCase().replace(/[ _]+/g, '');

const entries = (list: Entry[]) => list.map((e) => `${e.name}: ${e.value}`);
/** What is the same in several versions is only there once. */
const once = (texts: (string | undefined)[]) => [...new Set(texts.filter((t) => t !== undefined && t !== ''))] as string[];

const nodeTexts = (n: Node | undefined) =>
  n ? [n.title, n.subtitle, n.comment, n.class, ...n.pins.map((p) => [pinName(p), p.default].filter(Boolean).join(': ')), ...entries(n.properties)] : [];
const widgetTexts = (w: Widget | undefined) => (w ? [w.name, w.class, ...entries(w.slot), ...entries(w.properties)] : []);
/** In a conflict, what each side changed. */
const merged = (x: object) => ('merged' in x ? (x.merged as { label: string; ours?: string; theirs?: string }[]).flatMap((c) => [c.ours, c.theirs].map((v) => v && `${c.label}: ${v}`)) : []);

/** Everything that can be found. `T` is what the viewer opens. */
export function places<T>(graphs: (GraphDiff & T)[], tree: (TreeDiff & T) | undefined, tables: (Table & T)[]): Place<T>[] {
  return [
    ...graphs.flatMap((g) => g.nodes.map((n) => ({ target: g, id: n.id, name: (n.after ?? n.before)!.title, where: graphName(g), texts: once([...nodeTexts(n.after), ...nodeTexts(n.before), ...merged(n)]) }))),
    ...(tree?.items ?? []).map((w) => ({ target: tree!, id: w.id, name: (w.after ?? w.before)!.name, where: tree!.title, texts: once([...widgetTexts(w.after), ...widgetTexts(w.before), ...merged(w)]) })),
    ...tables.flatMap((t) => t.rows.map((r) => {
      const versions = (cell: object) => once(Object.entries(cell).map(([key, value]) => (key === 'who' ? undefined : (value as string | undefined))));
      return { target: t, id: r.id, name: versions(r.cells[0]!).at(-1) ?? r.id, where: t.title, texts: once(r.cells.flatMap((c, i) => versions(c).flatMap((v) => v.split('\n')).map((v) => (i ? `${t.columns[i]!.name}: ${v}` : v)))) };
    })),
  ];
}

/** The places with this text: first those that are called so, then those with it in their name. */
export function find<T>(all: Place<T>[], text: string): Hit<T>[] {
  const wanted = plain(text);
  if (!wanted) return [];
  const rank = (name: string) => (plain(name) === wanted ? 0 : plain(name).includes(wanted) ? 1 : 2);
  return all
    .flatMap((place): (Hit<T> & { rank: number })[] => {
      const first = rank(place.name);
      if (first < 2) return [{ ...place, rank: first }];
      const found = place.texts.find((t) => plain(t).includes(wanted));
      return found === undefined ? [] : [{ ...place, rank: 2, text: found }];
    })
    .sort((a, b) => a.rank - b.rank);
}
