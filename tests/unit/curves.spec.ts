import { expect, test } from '@playwright/test';
import { scale } from '../../src/viewer/curves';

test('an axis has round values, and its ends are the ends of the picture', () => {
  const { at, ticks } = scale([0, 3], 50, 350);
  expect(ticks).toEqual([0, 1, 2, 3]);
  expect([at(0), at(1.5), at(3)]).toEqual([50, 200, 350]);
  expect(scale([-90, 0], 0, 100).ticks).toEqual([-80, -60, -40, -20, 0]);
  expect(scale([1000, 7000], 0, 100).ticks).toEqual([2000, 4000, 6000]);
});

test('a flat curve is in the middle', () => {
  for (const value of [0, 5, -5]) expect(scale([value, value], 0, 100).at(value)).toBe(50);
});
