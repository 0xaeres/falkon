/** One run per key at a time; a call during a run folds into a single follow-up run, so a late request is never dropped. A failed run still lets the follow-up run, then rethrows the first error. */
export function oncePlusFollowUp<K>(fn: (key: K) => Promise<void>) {
  const running = new Set<K>();
  const again = new Set<K>();
  return async (key: K) => {
    if (running.has(key)) {
      again.add(key);
      return;
    }
    running.add(key);
    let failure: { error: unknown } | undefined;
    try {
      do {
        again.delete(key);
        try {
          await fn(key);
        } catch (error) {
          failure ??= { error };
        }
      } while (again.has(key));
    } finally {
      running.delete(key);
    }
    if (failure) throw failure.error;
  };
}
