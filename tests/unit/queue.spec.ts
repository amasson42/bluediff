import { expect, test } from '@playwright/test';
import { queue } from '../../src/parser/queue';

test('runs a few tasks at a time, and goes on after failures', async () => {
  const inTurn = queue(4);
  let running = 0;
  let most = 0;
  const results = await Promise.allSettled(
    Array.from({ length: 20 }, (_, i) =>
      inTurn(async () => {
        most = Math.max(most, ++running);
        await new Promise((done) => setTimeout(done, 5));
        running--;
        if (i % 3 === 0) throw new Error('failed');
        return i;
      }),
    ),
  );
  expect(most).toBe(4);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(13);
});
