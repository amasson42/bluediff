// Says in a few words what an asset is and what changed in it.

import type { GraphDiff, ModelDiff, RowDiff, TableDiff } from './diff';
import { readable } from './names';
import type { TreeDiff } from './tree';

export interface Summary {
  name: string;
  /** "Blueprint · Character". */
  kind: string;
  state: 'added' | 'removed' | 'changed' | 'same';
  /** "EventGraph: 5 changes", "Variables: Health, Speed". */
  lines: string[];
}

const NAMES = 3;
const LINES = 6;

/** A nested graph is named after the node it is in: "Idle", or "Idle to Run" for a transition. */
export function graphName(g: GraphDiff): string {
  if (!g.inside || g.inside === g.name) return g.name;
  return g.kind === 'transition' ? g.inside : `${g.name} (in ${g.inside})`;
}

export function countChanges(graph: GraphDiff): number {
  let count = graph.links.filter((l) => l.state !== 'same').length;
  for (const n of graph.nodes) count += n.state === 'same' ? 0 : n.state === 'changed' ? n.changes.length : 1;
  return count;
}

export const countRows = (t: TableDiff) => t.rows.filter((r) => r.state !== 'same').length + t.columns.filter((c) => c.state !== 'same').length;

export const countItems = (tree: TreeDiff) => tree.items.filter((w) => w.state !== 'same').length;

/** Whether the picture that the artist imported is another one. The small one of the editor says nothing. */
const otherImage = ({ single, before, after }: ModelDiff) => {
  const [old, now] = [before?.image, after?.image];
  return !single && old?.id !== now?.id && (now ?? old)!.title === 'Image';
};

/** Whether there is a difference in what Bluediff shows. */
export const isChanged = (diff: ModelDiff) =>
  !diff.single && (diff.graphs.some((g) => g.state !== 'same') || diff.tables.some(countRows) || !!(diff.tree && countItems(diff.tree)) || otherImage(diff));

export function summarize(diff: ModelDiff): Summary {
  const { single, before, after, graphs, tree, tables } = diff;
  const model = (after ?? before)!;
  const type = model.class === 'World' ? 'Map' : readable(model.class.replace(/_C$/, ''));
  const parent = model.blueprint?.parent.split(/[./]/).at(-1)!.replace(/_C$/, '');
  const about = { name: model.name, kind: parent ? `${type} · ${parent}` : type };
  if (single) {
    // The parent class is in `kind`.
    const lines = tables.filter((t) => t.title !== 'Class').map((t) => `${t.title}: ${t.rows.length}`);
    if (tree) lines.unshift(`${tree.title}: ${tree.items.length}`);
    if (graphs.length) lines.unshift(`Graphs: ${some(graphs.map(graphName))}`);
    return { ...about, state: after ? 'added' : 'removed', lines };
  }

  const lines = graphs.filter((g) => g.state !== 'same').map((g) => {
    const count = countChanges(g);
    return `${graphName(g)}: ${g.state === 'changed' ? `${count} change${count > 1 ? 's' : ''}` : g.state === 'moved' ? 'only moved' : g.state}`;
  });
  if (otherImage(diff)) lines.push('Another image');
  if (tree && countItems(tree)) lines.push(`${tree.title}: ${some(tree.items.filter((w) => w.state !== 'same').map((w) => (w.after ?? w.before)!.name))}`);
  for (const t of tables) {
    if (!countRows(t)) continue;
    const columns = t.columns.filter((c) => c.state !== 'same').map((c) => `column ${c.name}`);
    lines.push(`${t.title}: ${some([...columns, ...t.rows.filter((r) => r.state !== 'same').map(rowName)])}`);
  }
  if (!lines.length) return { ...about, state: 'same', lines: ['No difference in what Bluediff shows'] };
  return { ...about, state: 'changed', lines: lines.length > LINES ? [...lines.slice(0, LINES), `and ${lines.length - LINES} more`] : lines };
}

const rowName = ({ id, cells }: RowDiff) => cells[0]?.after ?? cells[0]?.before ?? id;

function some(names: string[]): string {
  const shown = names.slice(0, NAMES).map((name) => {
    const [line = ''] = name.split('\n');
    return line.length > 40 ? `${line.slice(0, 39)}…` : line;
  });
  return shown.join(', ') + (names.length > NAMES ? ` and ${names.length - NAMES} more` : '');
}
