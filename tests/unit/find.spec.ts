import { expect, test } from '@playwright/test';
import { diffModels, type GraphDiff, type TableDiff } from '../../src/diff/diff';
import type { TreeDiff } from '../../src/diff/tree';
import { find, places } from '../../src/viewer/find';
import { load } from './models';

const search = (text: string, before: string, after?: string) => {
  const diff = diffModels(after ? load(before) : undefined, load(after ?? before));
  return find(places<GraphDiff | TreeDiff | TableDiff>(diff.graphs, diff.tree, diff.tables), text);
};

test('finds nodes by title, by setting and by the value of a pin', () => {
  const [first] = search('set priority level', '5.6_WBP_Notification_v1', '5.6_WBP_Notification');
  expect([first!.name, first!.text]).toEqual(['Set Priority Level', undefined]);
  // Spaces and capitals do not count, and the internal name is found too.
  expect(search('SETPRIORITYlevel', '5.6_WBP_Notification')[0]!.id).toBe(first!.id);
  // Those that are called so come first.
  const ranks = search('Return Node', '5.6_WBP_Notification').map((h) => (h.name === 'Return Node' ? 0 : 1));
  expect(ranks).toEqual([...ranks].sort());
  expect(ranks.length).toBeGreaterThan(0);
  expect(search('  ', '5.6_WBP_Notification')).toEqual([]);
});

test('finds a value of the old version, and rows of tables', () => {
  expect(search('Vanilla', '5.7_DT_GameDifficulty_v1', '5.7_DT_GameDifficulty').map((h) => h.where)).toContain('Rows');
  // A variable that has another name now.
  const [hit] = search('MaxTimeToShow', '5.6_WBP_Notification_v1', '5.6_WBP_Notification').filter((h) => h.where === 'Variables');
  expect([hit!.name, hit!.text]).toEqual(['MaxTime', 'MaxTimeToShow']);
});
