import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hasShards } from "./zoekt";
import { oncePlusFollowUp } from "./oncePlusFollowUp";

const dirWith = (files: string[]) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "shards-"));
  for (const f of files) fs.writeFileSync(path.join(d, f), "");
  return d;
};

test("hasShards: complete, gap, tmp present, empty, other repo", () => {
  assert.equal(hasShards(5, dirWith(["1_5_v17.00000.zoekt", "1_5_v17.00001.zoekt"])), true);
  assert.equal(hasShards(5, dirWith(["1_5_v17.00000.zoekt", "1_5_v17.00002.zoekt"])), false);
  assert.equal(hasShards(5, dirWith(["1_5_v17.00001.zoekt"])), false);
  assert.equal(hasShards(5, dirWith(["1_5_v17.00000.zoekt", "1_5_v17.00001.zoekt.123.tmp"])), false);
  assert.equal(hasShards(5, dirWith([])), false);
  assert.equal(hasShards(5, dirWith(["1_55_v17.00000.zoekt"])), false);
  assert.equal(hasShards(5, path.join(os.tmpdir(), "no-such-dir-xyz")), false);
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
