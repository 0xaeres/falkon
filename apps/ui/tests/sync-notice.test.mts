import assert from "node:assert/strict";
import test from "node:test";
import type { Status } from "@falkon/contracts";
import { syncedSince, syncNotice } from "../src/features/status/sync-notice";

const status = (over: Partial<Status> = {}): Status => ({
  productId: "p", verdict: "Current", sentence: "", generation: "g-1", generationAt: 1, nextGeneration: null, build: "idle", stage: 4, progress: 100, sync: "current", gaps: [], scenario: "current", ...over,
});
const UNCHANGED = "Already up to date. No new commits to index.";
const UPDATED = "Sync finished. Index updated.";

test("no click pending: nothing shows, even with a finished sync", () => {
  assert.equal(syncNotice(status({ lastSync: { outcome: "updated", at: 10 } }), null), null);
});
test("not before the sync finishes: no lastSync, or finished at or before the baseline", () => {
  assert.equal(syncNotice(status({ lastSync: null }), 0), null);
  assert.equal(syncNotice(status(), 0), null);
  assert.equal(syncNotice(status({ lastSync: { outcome: "unchanged", at: 10 } }), 10), null);
  assert.equal(syncNotice(status({ lastSync: { outcome: "unchanged", at: 10 } }), 20), null);
});
test("not while building", () => {
  assert.equal(syncNotice(status({ build: "building", lastSync: { outcome: "updated", at: 10 } }), 5), null);
});
test("failed scenario shows nothing new", () => {
  assert.equal(syncNotice(status({ scenario: "failed", lastSync: { outcome: "updated", at: 10 } }), 5), null);
});
test("finished after the click: the unchanged or updated message", () => {
  assert.equal(syncNotice(status({ lastSync: { outcome: "unchanged", at: 10 } }), 5), UNCHANGED);
  assert.equal(syncNotice(status({ lastSync: { outcome: "updated", at: 10 } }), 5), UPDATED);
});
test("baseline is the prior finished-sync time, 0 when none", () => {
  assert.equal(syncedSince(undefined), 0);
  assert.equal(syncedSince(status({ lastSync: null })), 0);
  assert.equal(syncedSince(status({ lastSync: { outcome: "updated", at: 7 } })), 7);
});

import { startPolling, startSync, stepSync, POLL_MAX, POLL_MS } from "../src/features/status/sync-notice";

test("click while idle: baseline is the current sync, a newer finished one notifies", () => {
  const p = startSync(status({ lastSync: { outcome: "updated", at: 7 } }))!;
  assert.deepEqual(stepSync(p, status({ lastSync: { outcome: "updated", at: 7 } })).message, null);
  assert.equal(stepSync(p, status({ lastSync: { outcome: "unchanged", at: 9 } })).message, UNCHANGED);
});
test("click during a build: the earlier build finishing does not notify, a later newer sync does", () => {
  let p = startSync(status({ build: "building", lastSync: { outcome: "updated", at: 7 } }))!;
  assert.equal(stepSync(p, status({ build: "building", lastSync: { outcome: "updated", at: 7 } })).message, null);
  // the earlier build finishes: not-building with a newer lastSync, still ignored; baseline moves up
  const r = stepSync(p, status({ lastSync: { outcome: "updated", at: 12 } }));
  assert.equal(r.message, null);
  p = r.pending!;
  assert.equal(stepSync(p, status({ lastSync: { outcome: "updated", at: 12 } })).message, null);
  assert.equal(stepSync(p, status({ lastSync: { outcome: "unchanged", at: 15 } })).message, UNCHANGED);
});
test("click during a build with no sync yet: nothing until a later finished sync", () => {
  const p = startSync(status({ build: "building", lastSync: null }))!;
  const r = stepSync(p, status({ lastSync: null }));
  assert.equal(r.message, null);
  assert.equal(stepSync(r.pending!, status({ lastSync: { outcome: "updated", at: 3 } })).message, UPDATED);
});

test("polling: ticks every POLL_MS, at most POLL_MAX times; stop cancels the armed timer", () => {
  let next: (() => void) | null = null;
  const delays: number[] = [];
  const cleared: unknown[] = [];
  let ticks = 0;
  const stop = startPolling(() => ticks++, (f, m) => ((next = f), delays.push(m), `t${delays.length}`), (t) => cleared.push(t));
  while (next) {
    const f: () => void = next;
    next = null;
    f();
  }
  assert.equal(ticks, POLL_MAX);
  assert.deepEqual([...new Set(delays)], [POLL_MS]);
  stop();
  assert.deepEqual(cleared, [`t${POLL_MAX}`]);
});
