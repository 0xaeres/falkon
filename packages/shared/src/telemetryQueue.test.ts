import assert from "node:assert/strict";
import { test } from "node:test";
import { createExportQueue } from "./telemetry/queue";

test("a full queue drops newest and counts the drop, including while an export is in flight", async () => {
  const delivered: number[] = [];
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let started!: () => void;
  const exporting = new Promise<void>((resolve) => { started = resolve; });
  const queue = createExportQueue<number>(2, async (item) => {
    delivered.push(item);
    started();
    await held;
  });

  assert.equal(queue.enqueue(1), true);
  assert.deepEqual(delivered, []);
  await exporting;
  assert.equal(queue.enqueue(2), true);
  assert.equal(queue.enqueue(3), false);
  assert.equal(queue.dropped, 1);
  release();
  assert.equal(await queue.flush(500), true);
  assert.deepEqual(delivered, [1, 2]);
});

test("a synchronous exporter throw never reaches enqueue or flush, and later items drain", async () => {
  const delivered: number[] = [];
  const queue = createExportQueue<number>(2, (item) => {
    if (item === 1) throw new Error("export failed");
    delivered.push(item);
  });
  assert.equal(queue.enqueue(1), true);
  assert.equal(queue.enqueue(2), true);

  assert.equal(await queue.flush(500), true);
  assert.deepEqual(delivered, [2]);
});

test("a rejected export never reaches flush", async () => {
  const queue = createExportQueue<number>(1, async () => { throw new Error("export rejected"); });
  assert.equal(queue.enqueue(1), true);
  assert.equal(await queue.flush(500), true);
});

test("a hung export never blocks enqueue and flush honors its timeout", { timeout: 1_000 }, async () => {
  const queue = createExportQueue<number>(1, () => new Promise<void>(() => {}));
  assert.equal(queue.enqueue(1), true);
  const start = performance.now();
  assert.equal(await queue.flush(30), false);
  assert.ok(performance.now() - start >= 20);
  assert.equal(queue.enqueue(2), false);
});

test("a per-item deadline counts a hung export and lets later items drain", async () => {
  const delivered: number[] = [];
  let rejectLate!: (error: Error) => void;
  const hung = new Promise<void>((_, reject) => { rejectLate = reject; });
  const queue = createExportQueue<number>(2, (item) => {
    if (item === 1) return hung;
    delivered.push(item);
  }, 20);

  assert.equal(queue.enqueue(1), true);
  assert.equal(queue.enqueue(2), true);
  assert.equal(await queue.flush(300), true);
  assert.deepEqual(delivered, [2]);
  assert.equal(queue.timedOut, 1);
  assert.equal(queue.dropped, 1);

  rejectLate(new Error("late export failure"));
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(queue.dropped, 1);
});
