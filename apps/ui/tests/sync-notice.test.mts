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

import { oneAtATime } from "../src/features/status/sync-notice";

test("two quick clicks start one sync; the next click after it ends starts another", async () => {
  let sends = 0;
  let finish!: () => void;
  const once = oneAtATime();
  const start = () => once(() => (sends++, new Promise<void>((resolve) => (finish = resolve))));
  const first = start();
  void start();
  assert.equal(sends, 1);
  finish();
  await first;
  void start();
  assert.equal(sends, 2);
  finish();
});

test("one click is reported once, however often the status is seen again", () => {
  let pending = startSync(status({ lastSync: null })) as ReturnType<typeof startSync> | null;
  const said: string[] = [];
  const done = status({ lastSync: { outcome: "updated", at: 3 } });
  for (const seen of [status({ build: "building", lastSync: null }), done, done, done]) {
    if (!pending) break;
    const step = stepSync(pending, seen);
    pending = step.pending;
    if (step.message) said.push(step.message);
  }
  assert.deepEqual(said, [UPDATED]);
});

const broken = (name: string, over: Partial<Status> = {}) =>
  status({ scenario: "failed", sync: "failed", gaps: [{ count: 1, title: "Repository failed to sync", detail: name }], ...over });
const reading = status({ generation: null, scenario: "building", build: "building", lastSync: null });

test("syncing ends on a new failure, not on the one the click was about", () => {
  assert.notEqual(stepSync(startSync(status()), broken("a")).pending, undefined);
  assert.equal(stepSync(startSync(status()), broken("a")).pending, null);
  let p = startSync(broken("a"));
  p = stepSync(p, broken("a")).pending!;
  assert.ok(p, "the same failure, unchanged: still syncing");
  assert.equal(stepSync(p, broken("b")).pending, null);
  // read again, then the same repository fails again: that is news
  p = stepSync(p, reading).pending!;
  assert.equal(stepSync(p, broken("a")).pending, null);
});
test("a failure during an earlier build ends syncing too", () => {
  assert.equal(stepSync(startSync(reading), broken("a", { build: "building" })).pending, null);
});
test("syncing ends when the bounded re-check gives up, after the last tick", () => {
  let next: (() => void) | null = null;
  const seen: string[] = [];
  startPolling(() => seen.push("tick"), (f) => (next = f), () => {}, () => seen.push("gave up"));
  while (next) {
    const f: () => void = next;
    next = null;
    f();
  }
  assert.equal(seen.length, POLL_MAX + 1);
  assert.equal(seen.at(-1), "gave up");
});
