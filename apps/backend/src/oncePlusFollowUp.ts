/** One run per key at a time; a call during a run folds into a single follow-up run, so a late request is never dropped. */
export function oncePlusFollowUp<K>(fn: (key: K) => Promise<void>) {
  const running = new Set<K>();
  const again = new Set<K>();
  return async (key: K) => {
    if (running.has(key)) {
      again.add(key);
      return;
    }
    running.add(key);
    try {
      do {
        again.delete(key);
        await fn(key);
      } while (again.has(key));
    } finally {
      running.delete(key);
      again.delete(key);
    }
  };
}
