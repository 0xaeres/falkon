import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { shardCount } from "./zoekt";
import { oncePlusFollowUp } from "./oncePlusFollowUp";

const dirWith = (files: string[]) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "shards-"));
  for (const f of files) fs.writeFileSync(path.join(d, f), "");
  return d;
};

test("shardCount: complete set size; 0 for gap, tmp present, empty, other repo", () => {
  assert.equal(shardCount(5, dirWith(["1_5_v17.00000.zoekt", "1_5_v17.00001.zoekt"])), 2);
  assert.equal(shardCount(5, dirWith(["1_5_v17.00000.zoekt", "1_5_v17.00002.zoekt"])), 0);
  assert.equal(shardCount(5, dirWith(["1_5_v17.00001.zoekt"])), 0);
  assert.equal(shardCount(5, dirWith(["1_5_v17.00000.zoekt", "1_5_v17.00001.zoekt.123.tmp"])), 0);
  assert.equal(shardCount(5, dirWith([])), 0);
  assert.equal(shardCount(5, dirWith(["1_55_v17.00000.zoekt"])), 0);
  assert.equal(shardCount(5, path.join(os.tmpdir(), "no-such-dir-xyz")), 0);
});

test("oncePlusFollowUp: a call during a run triggers one more run; none lost, none concurrent", async () => {
  const log: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let n = 0;
  const run = oncePlusFollowUp<number>(async (k) => {
    const i = ++n;
    log.push(`start${i}:${k}`);
    if (i === 1) await gate;
    log.push(`end${i}`);
  });
  const first = run(1);
  await run(1);
  await run(1); // two arrivals mid-run fold into one follow-up
  await run(2); // other key is independent
  release();
  await first;
  assert.deepEqual(log, ["start1:1", "start2:2", "end2", "end1", "start3:1", "end3"]);
});

test("oncePlusFollowUp: first run rejects, the follow-up still runs, then the original error is rethrown", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const calls: number[] = [];
  const run = oncePlusFollowUp<number>(async () => {
    calls.push(calls.length + 1);
    if (calls.length === 1) {
      await gate;
      throw new Error("boom");
    }
  });
  const first = run(1);
  await run(1);
  release();
  await assert.rejects(first, /boom/);
  assert.deepEqual(calls, [1, 2]);
  await run(1); // usable again afterwards
  assert.deepEqual(calls, [1, 2, 3]);
});
