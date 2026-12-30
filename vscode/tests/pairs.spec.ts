import { expect, test } from '@playwright/test';
import { Pairs, type Half } from '../src/pairs';

const git = (ref: string, path = '/A', column = 1): Half => ({ scheme: 'git', path, ref, column });
const file = (path = '/A', column = 1): Half => ({ scheme: 'file', path, column });

function setup() {
  const clock = { time: 0 };
  return { clock, pairs: new Pairs<Half>(() => clock.time) };
}

test('pairs both halves, in any order', () => {
  for (const [before, after] of [[git('HEAD'), file()], [git('~'), file()], [git('HEAD'), git('')], [git('abc^'), git('abc')]] as const) {
    const { pairs } = setup();
    expect(pairs.add(before)).toBeUndefined();
    expect(pairs.add(after)).toBe(before);
    expect(pairs.of(before)).toEqual({ other: after, side: 'before' });
    expect(pairs.of(after)).toEqual({ other: before, side: 'after' });
  }
  const { pairs } = setup();
  const [before, after] = [git('HEAD'), file()];
  pairs.add(after);
  pairs.add(before);
  expect(pairs.of(before)?.side).toBe('before');
});

test('does not pair another column, another file, the same version or an older tab', () => {
  const { pairs, clock } = setup();
  pairs.add(file());
  expect(pairs.add(git('HEAD', '/A', 2))).toBeUndefined();
  expect(pairs.add(git('HEAD', '/B'))).toBeUndefined();
  expect(pairs.add(file())).toBeUndefined();
  clock.time = 5000;
  expect(pairs.add(git('HEAD'))).toBeUndefined();
});

test('the same file in two diffs', () => {
  const { pairs } = setup();
  const all = [git('HEAD'), git(''), git('~'), file()];
  for (const half of all) pairs.add(half);
  expect(pairs.of(all[1]!)?.other).toBe(all[0]);
  expect(pairs.of(all[3]!)?.other).toBe(all[2]);
});

test('a renamed file, only when there is no doubt', () => {
  const { pairs } = setup();
  const [old, now, third] = [git('HEAD', '/Old'), git('', '/New'), git('HEAD', '/Third')];
  pairs.add(old);
  pairs.add(now);
  expect(pairs.addRenamed(old)).toBe(now);
  expect(pairs.of(old)?.side).toBe('before');
  pairs.remove(now);
  expect(pairs.of(old)).toBeUndefined();

  const other = setup().pairs;
  for (const half of [old, now, third]) other.add(half);
  expect(other.addRenamed(old)).toBeUndefined();
});
