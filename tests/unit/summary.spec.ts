import { expect, test } from '@playwright/test';
import { diffModels } from '../../src/diff/diff';
import { summarize } from '../../src/diff/summary';
import { linkTo, readLink } from '../../src/forge/link';
import { load } from './models';

const pair = (before: string | undefined, after: string | undefined) => summarize(diffModels(before ? load(before) : undefined, after ? load(after) : undefined));

test('says what changed in a file', () => {
  expect(pair('5.6_WBP_Notification_v1', '5.6_WBP_Notification')).toEqual({
    name: 'WBP_Notification',
    kind: 'Widget Blueprint · UserWidget',
    state: 'changed',
    lines: ['SetNewData: 10 changes', 'ReturnData: 3 changes', 'AddTime: 24 changes', 'GetTimeScore: added', 'Variables: MaxTime, Priority level'],
  });
  expect(pair('5.2_PA_GC_SourceType_v1', '5.2_PA_GC_SourceType')).toEqual({
    name: 'PA_GC_SourceType', kind: 'Physics Asset', state: 'changed', lines: ['Bodies: Spine_03, Clavicle_L, Clavicle_L to Spine_03 and 17 more'],
  });
  expect(pair('5.2_BP_Enemy', '5.2_BP_Enemy')).toMatchObject({ state: 'same', lines: ['No difference in what Bluediff shows'] });
});

test('says what is in a file that has one version', () => {
  const lines = ['Graphs: EventGraph, UserConstructionScript, checkLedgePatrolWalking and 2 more', 'Timelines: 2', 'Variables: 5', 'Components: 9'];
  expect(pair(undefined, '5.2_BP_Enemy')).toEqual({ name: 'BP_Enemy', kind: 'Blueprint · PaperZDCharacter', state: 'added', lines });
  expect(pair('5.2_BP_Enemy', undefined)).toMatchObject({ state: 'removed', lines });
  expect(pair(undefined, '5.2_RoomStart.umap').kind).toBe('Map · RoomLevel');
});

test('another image is a change, another preview is not', () => {
  const texture = load('5.4_T_Skill');
  expect(texture.image?.title).toBe('Image');
  const other = (title: string) => summarize(diffModels({ ...texture, image: { ...texture.image!, title } }, { ...texture, image: { ...texture.image!, title, id: 'other' } }));
  expect(other('Image')).toMatchObject({ state: 'changed', lines: ['Another image'] });
  expect(other('Preview').state).toBe('same');
});

test('a link gives back what it was made from', () => {
  const target = { path: 'Content/Été & co/BP #1.uasset', view: 'EventGraph=a&b', node: 'A+B 1' };
  const link = linkTo('https://forge.example/a/b/pulls/1/files?style=split#diff-1', target);
  expect(link).toMatch(/^https:\/\/forge\.example\/a\/b\/pulls\/1\/files\?style=split#bluediff-[\w-]+$/);
  expect(readLink(link)).toEqual(target);
  expect(readLink(linkTo('https://forge.example/', { path: 'A.uasset' }))).toEqual({ path: 'A.uasset' });
  expect(readLink('https://forge.example/#diff-1')).toBeUndefined();
  expect(readLink('https://forge.example/#bluediff-A')).toBeUndefined();
  expect(readLink('https://forge.example/')).toBeUndefined();
});
