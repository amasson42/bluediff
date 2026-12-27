/** Runs tasks a few at a time. A task that fails gives its place to the next one. */
export function queue(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (running < max) running++;
    else await new Promise<void>((start) => waiting.push(start));
    try {
      return await task();
    } finally {
      // The next one takes this place, so `running` does not change.
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}
