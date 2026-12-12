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
