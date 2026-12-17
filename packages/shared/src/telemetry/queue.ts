/** Capacity includes the current export. Its signal aborts when the deadline expires. */
export function createExportQueue<T>(
  capacity: number,
  exportItem: (item: T, signal: AbortSignal) => void | Promise<void>,
  timeoutMs = 2_000,
) {
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError("Invalid export queue capacity");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw new RangeError("Invalid export item timeout");
  }

  const pending: T[] = [];
  const flushed = new Set<() => void>();
  let running = false;
  let dropped = 0;
  let timedOut = 0;

  async function drain() {
    while (pending.length > 0) {
      const item = pending[0]!;
      const controller = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut++;
          controller.abort();
          reject(controller.signal.reason);
        }, timeoutMs).unref();
      });
      try {
        await Promise.race([exportItem(item, controller.signal), deadline]);
      } catch {
        dropped++;
      } finally {
        clearTimeout(timer);
      }
      pending.shift();
    }
    running = false;
    for (const finish of flushed) finish();
  }

  return {
    get dropped() { return dropped; },
    get timedOut() { return timedOut; },
    enqueue(item: T) {
      if (pending.length >= capacity) {
        dropped++;
        return false;
      }
      pending.push(item);
      if (!running) {
        running = true;
        setImmediate(() => { void drain(); });
      }
      return true;
    },
    flush(timeoutMs: number): Promise<boolean> {
      if (!running) return Promise.resolve(true);
      return new Promise((resolve) => {
        function finish() {
          clearTimeout(timer);
          flushed.delete(finish);
          resolve(true);
        }
        const timer = setTimeout(() => {
          flushed.delete(finish);
          resolve(false);
        }, timeoutMs);
        flushed.add(finish);
      });
    },
  };
}
