// Pull request import over a real temporary git repository and recorded snapshot pages (no network): the linker rules,
// verification against the clone, idempotent re-import and comment replacement. Runs on the in-memory store, and on
// Postgres too when PROVENANCE_TEST_DATABASE_URL is set.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { NoAccess, RateLimited, type Discussion, type DiscussionSource, type ProvenanceStore } from "@falkon/shared";
import { pr } from "../../../packages/shared/src/provenance.contract";
import { fakeProvenanceStore } from "../../../packages/shared/src/provenance.fake";
import { MAX_TEXT, importDiscussions, snapshotSource } from "./discussions";
import { pgClose, pgSkip, pgTestStore } from "./provenancePg.testing";

const APP = "example.test/acme/app", LIB = "example.test/acme/lib", BARE = "example.test/acme/bare";
const SET = [APP, LIB, BARE];
const KEYS = ["TRUNK", "RESTWS", "O3"];

const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "D", GIT_AUTHOR_EMAIL: "d@example.test", GIT_COMMITTER_NAME: "D", GIT_COMMITTER_EMAIL: "d@example.test" };

/** A repository with one pull request merged each way GitHub merges, plus a force-pushed and a stale branch. */
function seedRepo(tag: string) {
  const dir = tmp("falkon-prs-");
  const git = (...a: string[]) => execFileSync("git", ["-c", "commit.gpgsign=false", ...a], { cwd: dir, env, encoding: "utf8" }).trim();
  let n = 0;
  const commit = (msg: string) => { fs.writeFileSync(path.join(dir, `f${n++}.txt`), tag + msg); git("add", "."); git("commit", "-qm", msg); return git("rev-parse", "HEAD"); };
  git("init", "-q", "-b", "main");
  commit("initial");
  const s1 = commit("Add login (#1)"); // squash merge of #1, which GitHub records as its merge commit
  const s2 = commit("Fix typo (#2)"); // squash merge of #2, whose record lacks the merge commit
  git("checkout", "-qb", "feature");
  const f1 = commit("feature work");
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "feature", "-m", "Merge pull request #3 from acme/feature");
  const m3 = git("rev-parse", "HEAD");
  git("checkout", "-qb", "feat4"); commit("more work"); git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "feat4", "-m", "Merge pull request #4 from acme/feat4");
  const m4 = git("rev-parse", "HEAD");
  const r1 = commit("step one"), r2 = commit("step two"); // #5 rebased onto main: GitHub records the last commit
  const n99 = commit("Unrelated (#99)"); // names a pull request the snapshot does not have
  const head = git("rev-parse", "HEAD");
  git("checkout", "-qb", "pr6");
  const forced = commit("first push of #6");
  git("reset", "-q", "--hard", "main");
  const pushed = commit("second push of #6"); // the first push is now unreachable from any branch
  git("checkout", "-qb", "stale", "main");
  const stale = commit("never merged");
  git("checkout", "-q", "main");
  return { dir, head, s1, s2, f1, m3, m4, r1, r2, n99, forced, pushed, stale };
}

const pull = (number: number, o: Record<string, unknown> = {}) => ({
  number, title: `PR ${number}`, body: "", state: "closed", merged: true, mergedAt: "2025-01-02T00:00:00Z", createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-02T00:00:00Z", closedAt: "2025-01-02T00:00:00Z", authorLogin: "dev", headRef: `branch-${number}`, baseRef: "main",
  mergeCommitSha: null, url: `https://github.com/acme/app/pull/${number}`, labels: [], comments: [], reviews: [], reviewComments: [], files: [], truncated: {}, ...o,
});
function writeSnapshot(root: string, repo: string, pulls: ReturnType<typeof pull>[]) {
  const dir = path.join(root, repo, "pulls");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(root, repo, "_meta.json"), JSON.stringify({ repo, owner: "acme" }));
  for (const p of pulls) fs.writeFileSync(path.join(dir, `${p.number}.json`), JSON.stringify(p));
}

const g = seedRepo("app");
const lib = seedRepo("lib");
const comment = (id: number, body: string, at = "2025-01-01T12:00:00Z") => ({ id, authorLogin: "rev", body, createdAt: at, updatedAt: at });
const appPulls = () => [
  pull(1, { mergeCommitSha: g.s1, body: "Adds login. Fixes O3-100" }),
  pull(2, { body: "typo" }),
  pull(3, { mergeCommitSha: g.m3, headRef: "TRUNK-30-feature" }),
  pull(4),
  pull(5, { mergeCommitSha: g.r2 }),
  pull(6, { state: "open", merged: false, mergedAt: null, closedAt: null, headRef: "pr6", updatedAt: "2025-01-03T00:00:00Z" }),
  pull(7, { mergeCommitSha: g.stale }),
  pull(8, { body: "Fixes TRUNK-10 and RESTWS-20, follows #1", comments: [comment(81, "first"), comment(82, "second")], reviews: [{ id: 83, authorLogin: "rev", state: "APPROVED", body: "", submittedAt: "2025-01-01T13:00:00Z" }], reviewComments: [{ id: 84, authorLogin: "rev", body: "nit", path: "f1.txt", line: 1, createdAt: "2025-01-01T14:00:00Z", updatedAt: "2025-01-01T14:00:00Z" }], files: [{ path: "f1.txt", additions: 1, deletions: 0 }] }),
  pull(9, { title: "", body: null }),
  pull(10, { body: "x".repeat(70_000), comments: [comment(101, "y".repeat(70_000))], truncated: { comments: true, files: true }, files: [{ path: "big", additions: 9, deletions: 9 }] }),
  pull(11, { mergeCommitSha: "e".repeat(40) }),
];

function setup() {
  const snap = tmp("falkon-snapshot-");
  writeSnapshot(snap, "app", appPulls());
  writeSnapshot(snap, "lib", [pull(1, { title: "lib one", mergeCommitSha: lib.s1 })]);
  return snap;
}

type Make = (names: string[]) => Promise<{ store: ProvenanceStore; id: (n: string) => number }>;
const variants: [string, Make, boolean | string][] = [
  ["fake store", async (names) => { const ids = Object.fromEntries(names.map((n, i) => [n, i + 1])); return { store: fakeProvenanceStore(ids), id: (n) => ids[n]! }; }, false],
  ["postgres", pgTestStore, pgSkip],
];
after(() => pgClose());

for (const [label, make, skip] of variants) {
  const run = async (store: ProvenanceStore, id: (n: string) => number, snap: string) => {
    const src = snapshotSource(snap);
    return {
      app: await importDiscussions(store, src, { id: id(APP), name: APP, dir: g.dir, head: g.head }, KEYS),
      lib: await importDiscussions(store, src, { id: id(LIB), name: LIB, dir: lib.dir, head: lib.head }, KEYS),
      bare: await importDiscussions(store, src, { id: id(BARE), name: BARE, dir: g.dir, head: g.head }, KEYS),
    };
  };
  const commitLinksOf = async (store: ProvenanceStore, n: number, repo = APP) =>
    (await store.links(SET, { kind: "pr", repo, number: n }, { unverified: true })).links.filter((l) => l.fromKind === "commit").map((l) => [l.fromRef, l.source, l.verified]);

  test(`${label}: squash, merge-commit, rebase and force-pushed pull requests link to the right commits`, { skip }, async () => {
    const { store, id } = await make(SET);
    const r = await run(store, id, setup());
    assert.deepEqual([r.app?.imported, r.app?.total, r.lib?.imported, r.bare], [11, 11, 1, undefined]);
    assert.deepEqual(await commitLinksOf(store, 1), [[g.s1, "merge-commit-sha", true]], "squash: the merge commit rule wins over the (#1) subject");
    assert.deepEqual(await commitLinksOf(store, 2), [[g.s2, "squash-subject", true]]);
    assert.deepEqual(await commitLinksOf(store, 3), [[g.m3, "merge-commit-sha", true]], "merge commit, not the feature commit");
    assert.deepEqual(await commitLinksOf(store, 4), [[g.m4, "merge-subject", true]]);
    assert.deepEqual(await commitLinksOf(store, 5), [[g.r2, "merge-commit-sha", true]], "rebase: the recorded last commit only");
    assert.deepEqual(await commitLinksOf(store, 6), [], "force-pushed open pull request: its head commits are never provenance");
    assert.deepEqual(await commitLinksOf(store, 7), [[g.stale, "merge-commit-sha", false]], "in the clone but not on the indexed head");
    assert.deepEqual(await commitLinksOf(store, 11), [["e".repeat(40), "merge-commit-sha", false]], "not in the clone");
    for (const sha of [g.f1, g.r1, g.n99, g.forced, g.pushed]) assert.deepEqual((await store.links(SET, { kind: "commit", sha }, { unverified: true })).links, [], sha);
    assert.deepEqual((await store.links(SET, { kind: "commit", sha: g.stale })).links, [], "unverified links are hidden by default");
    assert.deepEqual((await store.links(SET, { kind: "commit", sha: g.s1 })).links.map((l) => [l.repo, l.toRef]), [[APP, "1"]]);
    assert.deepEqual((await store.links(SET, { kind: "commit", sha: lib.s1 })).links.map((l) => [l.repo, l.toRef]), [[LIB, "1"]], "same number, other repository");
    assert.equal((await store.getDiscussion(SET, LIB, 1) as { title: string }).title, "lib one");
    assert.equal((await store.getDiscussion(SET, APP, 1) as { title: string }).title, "PR 1");
  });

  test(`${label}: ticket keys and body references; empty body; very large pull request flagged; never-imported repository is a gap`, { skip }, async () => {
    const { store, id } = await make(SET);
    await run(store, id, setup());
    const to = async (n: number) => (await store.links(SET, { kind: "pr", repo: APP, number: n })).links.filter((l) => l.fromKind === "pr" && l.fromRef === String(n)).map((l) => `${l.toKind}:${l.toRef}`).sort();
    assert.deepEqual(await to(8), ["pr:1", "ticket:RESTWS-20", "ticket:TRUNK-10"], "both ticket keys");
    assert.deepEqual(await to(1), ["ticket:O3-100"]);
    assert.deepEqual(await to(3), ["ticket:TRUNK-30"], "from the head branch name");
    assert.deepEqual(await to(9), []);
    const empty = await store.getDiscussion(SET, APP, 9);
    assert.ok(empty && !("gap" in empty) && empty.body === "" && empty.title === "");
    const big = await store.getDiscussion(SET, APP, 10);
    assert.ok(big && !("gap" in big));
    assert.deepEqual([big.body.length, big.comments[0]!.body.length, big.truncated], [65_536, 65_536, ["body", "commentBodies", "comments", "files"]]);
    const eight = await store.getDiscussion(SET, APP, 8);
    assert.ok(eight && !("gap" in eight));
    assert.deepEqual(eight.comments.map((c) => [c.externalId, c.kind]), [["81", "issue_comment"], ["82", "issue_comment"], ["83", "review"], ["84", "review_comment"]]);
    assert.deepEqual(await store.getDiscussion(SET, BARE, 1), { gap: `pull requests not ingested for ${BARE}` });
    assert.deepEqual((await store.links(SET, { kind: "ticket", key: "TRUNK-10" })).gaps, [`pull requests not ingested for ${BARE}`]);
  });

  test(`${label}: re-import is idempotent; an edited and a deleted comment are replaced`, { skip }, async () => {
    const { store, id } = await make(SET);
    const snap = setup();
    await run(store, id, snap);
    const dump = async () => Promise.all([...Array(12).keys()].map(async (n) => [await store.getDiscussion(SET, APP, n), await store.links(SET, { kind: "pr", repo: APP, number: n }, { unverified: true })]));
    const first = await dump();
    const again = await run(store, id, snap);
    assert.deepEqual([again.app?.imported, again.app?.commitLinks], [1, 7], "only the newest pull request (at the cursor) is read again; links recomputed");
    assert.deepEqual(await dump(), first);
    const state = await store.syncState(id(APP));
    assert.deepEqual([state?.status, state?.error, state?.importedCount, state?.headCommit, state?.cursorUpdatedAt], ["ok", null, 11, g.head, new Date("2025-01-03T00:00:00Z")]);
    writeSnapshot(snap, "app", [pull(8, { body: "Fixes TRUNK-10 only", updatedAt: "2025-02-01T00:00:00Z", comments: [comment(81, "first, edited")] })]);
    const third = await run(store, id, snap);
    assert.equal(third.app?.imported, 2, "#8 and #6 at the old cursor");
    const eight = await store.getDiscussion(SET, APP, 8);
    assert.ok(eight && !("gap" in eight));
    assert.deepEqual(eight.comments.map((c) => [c.externalId, c.body]), [["81", "first, edited"]]);
    assert.deepEqual(eight.files, []);
    assert.deepEqual((await store.links(SET, { kind: "pr", repo: APP, number: 8 })).links.filter((l) => l.fromKind === "pr").map((l) => l.toRef), ["TRUNK-10"]);
  });

  test(`${label}: a failed import leaves a fixed error and the repository a coverage gap`, { skip }, async () => {
    const { store, id } = await make(SET);
    await assert.rejects(importDiscussions(store, snapshotSource(setup()), { id: id(APP), name: APP, dir: g.dir, head: null }, KEYS));
    const state = await store.syncState(id(APP));
    assert.deepEqual([state?.status, state?.error, state?.lastSuccessAt], ["failed", "import failed", null]);
    assert.deepEqual(await store.getDiscussion(SET, APP, 1), { gap: `pull requests not ingested for ${APP}` });
  });

  test(`${label}: an odd pull request is cleaned or skipped and counted; the rest imports and the repository is no gap`, { skip }, async () => {
    const { store, id } = await make(SET);
    const snap = tmp("falkon-snapshot-");
    const emoji = "a".repeat(MAX_TEXT - 1) + "\u{1F600}tail"; // the cut at MAX_TEXT falls inside the surrogate pair
    writeSnapshot(snap, "app", [
      pull(20, { title: "a\u0000b", body: "x\u0000y", comments: [comment(201, "c\u0000d"), comment(202, "lone \uD800 surrogate")] }),
      pull(21, { body: emoji }),
      pull(23, { createdAt: "not a date" }),
      pull(24, { mergedAt: "garbage", closedAt: "2025-13-45T00:00:00Z" }),
      pull(25, { files: [{ path: "a", additions: 1.5, deletions: 3e9 }, { path: "b", additions: "7", deletions: -1 }], reviewComments: [{ id: 251, authorLogin: "r", body: "x", path: "a", line: 2.5, createdAt: "2025-01-01T00:00:00Z", updatedAt: "nope" }] }),
      pull(26, { mergeCommitSha: g.r1 }),
      pull(27, { mergeCommitSha: g.r1 }),
    ]);
    fs.writeFileSync(path.join(snap, "app", "pulls", "22.json"), "{not json");
    fs.writeFileSync(path.join(snap, "app", "pulls", "030.json"), JSON.stringify(pull(30, { title: "zero padded" })));
    fs.writeFileSync(path.join(snap, "app", "pulls", "31.json"), JSON.stringify(pull(1e12)));
    const target = { id: id(APP), name: APP, dir: g.dir, head: g.head };
    const r = await importDiscussions(store, snapshotSource(snap), target, KEYS);
    assert.deepEqual([r?.imported, r?.skipped], [7, 3], "22 (JSON), 23 (date) and 31 (number above int4) skipped");
    const state = await store.syncState(id(APP));
    assert.deepEqual([state?.status, state?.error, state?.skippedCount, state?.cursorUpdatedAt], ["ok", null, 3, null], "the cursor waits until nothing is skipped");
    const get = async (n: number) => { const d = await store.getDiscussion(SET, APP, n); assert.ok(d && !("gap" in d), String(n)); return d; };
    const nul = await get(20);
    assert.deepEqual([nul.title, nul.body, nul.comments.map((c) => c.body)], ["ab", "xy", ["cd", "lone \uFFFD surrogate"]]);
    const cut = await get(21);
    assert.deepEqual([cut.body.length, cut.body.endsWith("a"), cut.truncated], [MAX_TEXT - 1, true, ["body"]]);
    const dates = await get(24);
    assert.deepEqual([dates.mergedAt, dates.closedAt], [null, null]);
    const nums = await get(25);
    assert.deepEqual(nums.files.map((f) => [f.path, f.additions, f.deletions]), [["a", 0, 0], ["b", 0, 0]]);
    assert.deepEqual([nums.comments[0]!.line, nums.comments[0]!.updatedAt], [null, null]);
    assert.equal((await get(30)).title, "zero padded");
    assert.equal(await store.getDiscussion(SET, APP, 23), undefined);
    assert.deepEqual((await store.links(SET, { kind: "commit", sha: g.r1 })).links.map((l) => l.toRef).sort(), ["26", "27"], "two pull requests recording one merge commit are both linked");
    assert.deepEqual((await importDiscussions(store, snapshotSource(snap), target, KEYS))?.skipped, 3, "still counted on the next run");
  });

  // ---- sync state: rate-limit yield and no access (D115, D118) ----------------------------------------------------
  const D = (n: number) => new Date(`2025-03-0${n}T00:00:00Z`);
  type Item = Discussion | { skipped: string } | Error;
  /** A source that replays `items` per repository in order (a thrown Error ends the run), honouring `since`, and records every `since`. */
  const scripted = (items: Record<string, Item[]>, coversError: Record<string, Error> = {}) => {
    const since: (Date | null)[] = [];
    const source: DiscussionSource = {
      covers: async (r) => { if (coversError[r]) throw coversError[r]; return r in items; },
      async *pulls(r, s) {
        since.push(s);
        for (const i of items[r]!) {
          if (i instanceof Error) throw i;
          if ("skipped" in i || !s || i.updatedAt >= s) yield i;
        }
      },
    };
    return { source, since };
  };
  const p = (n: number) => pr(n, { updatedAt: D(n) });
  const wait = new RateLimited(new Date("2030-01-01T00:00:00Z"));
  const at = (id: (n: string) => number, name = APP) => ({ id: id(name), name, dir: g.dir, head: g.head });

  test(`${label}: a rate limit after three pull requests keeps them, parks the cursor and resumes after it`, { skip }, async () => {
    const { store, id } = await make(SET);
    const first = scripted({ [APP]: [p(1), p(2), p(3), wait, p(4), p(5)] });
    const r = await importDiscussions(store, first.source, at(id), KEYS);
    assert.equal(r?.imported, 3);
    assert.equal((await store.mergeCommits(id(APP))).length, 3);
    const s = await store.syncState(id(APP));
    assert.deepEqual([s?.status, s?.waitUntil, s?.cursorUpdatedAt, s?.error, s?.lastSuccessAt], ["waiting", wait.resetAt, D(3), null, null]);
    assert.deepEqual(await store.getDiscussion(SET, APP, 1), { gap: `pull requests not ingested for ${APP}` }, "a run that never finished is still a gap");
    const second = scripted({ [APP]: [p(1), p(2), p(3), p(4), p(5)] });
    await importDiscussions(store, second.source, at(id), KEYS);
    assert.deepEqual(second.since, [D(3)], "the next run starts at the cursor");
    const done = await store.syncState(id(APP));
    assert.deepEqual([done?.status, done?.waitUntil, done?.cursorUpdatedAt, done?.importedCount, done?.access], ["ok", null, D(5), 5, "ok"]);
  });

  test(`${label}: a rate limit on the very first item moves no cursor`, { skip }, async () => {
    const { store, id } = await make(SET);
    await importDiscussions(store, scripted({ [APP]: [p(1), p(2)] }).source, at(id), KEYS);
    await importDiscussions(store, scripted({ [APP]: [wait, p(3)] }).source, at(id), KEYS);
    const s = await store.syncState(id(APP));
    assert.deepEqual([s?.status, s?.cursorUpdatedAt, s?.waitUntil, s?.importedCount], ["waiting", D(2), wait.resetAt, 2]);
    assert.ok(s?.lastSuccessAt, "the earlier success stays");
  });

  test(`${label}: a rate limit after a skipped item keeps the cursor before the skipped item`, { skip }, async () => {
    const { store, id } = await make(SET);
    await importDiscussions(store, scripted({ [APP]: [p(1), { skipped: "2.json" }, p(3), wait] }).source, at(id), KEYS);
    const s = await store.syncState(id(APP));
    assert.deepEqual([s?.status, s?.cursorUpdatedAt, s?.skippedCount], ["waiting", D(1), 1]);
    assert.equal((await store.mergeCommits(id(APP))).length, 2, "the items after the skip are still stored");
  });

  test(`${label}: no access stores the verdict, imports nothing and leaves other repositories alone`, { skip }, async () => {
    const { store, id } = await make(SET);
    const { source } = scripted({ [APP]: [p(1)], [LIB]: [p(1), p(2)] }, { [APP]: new NoAccess() });
    const denied = await importDiscussions(store, source, at(id), KEYS);
    const fine = await importDiscussions(store, source, at(id, LIB), KEYS);
    assert.equal(denied?.imported, 0);
    assert.equal(fine?.imported, 2);
    const s = await store.syncState(id(APP));
    assert.deepEqual([s?.access, s?.status, s?.error, s?.lastSuccessAt, s?.cursorUpdatedAt], ["no-access", "ok", null, null, null]);
    assert.equal((await store.mergeCommits(id(APP))).length, 0);
    const l = await store.syncState(id(LIB));
    assert.deepEqual([l?.access, l?.status, l?.waitUntil], ["ok", "ok", null]);
  });

  test(`${label}: no access thrown mid-run keeps what was stored and a waiting repository does not block another`, { skip }, async () => {
    const { store, id } = await make(SET);
    const { source } = scripted({ [APP]: [p(1), new NoAccess(), p(2)], [LIB]: [wait, p(1)], [BARE]: [p(1)] });
    await importDiscussions(store, source, at(id), KEYS);
    await importDiscussions(store, source, at(id, LIB), KEYS);
    await importDiscussions(store, source, at(id, BARE), KEYS);
    assert.deepEqual([(await store.syncState(id(APP)))?.access, (await store.syncState(id(APP)))?.cursorUpdatedAt, (await store.mergeCommits(id(APP))).length], ["no-access", D(1), 1]);
    assert.equal((await store.syncState(id(LIB)))?.status, "waiting");
    assert.deepEqual([(await store.syncState(id(BARE)))?.status, (await store.mergeCommits(id(BARE))).length], ["ok", 1]);
  });

  test(`${label}: a rate limit raised by covers parks the repository; a waitUntil in the past resumes at once; a plain error still fails`, { skip }, async () => {
    const { store, id } = await make(SET);
    await importDiscussions(store, scripted({ [APP]: [p(1)] }, { [APP]: wait }).source, at(id), KEYS);
    assert.deepEqual([(await store.syncState(id(APP)))?.status, (await store.syncState(id(APP)))?.waitUntil], ["waiting", wait.resetAt]);
    await store.saveSyncState(id(APP), { ...(await store.syncState(id(APP)))!, waitUntil: new Date("2000-01-01T00:00:00Z") });
    const r = await importDiscussions(store, scripted({ [APP]: [p(1)] }).source, at(id), KEYS);
    assert.equal(r?.imported, 1);
    assert.deepEqual([(await store.syncState(id(APP)))?.status, (await store.syncState(id(APP)))?.waitUntil], ["ok", null]);
    await assert.rejects(importDiscussions(store, scripted({ [APP]: [new Error("boom")] }).source, at(id), KEYS), /boom/);
    assert.deepEqual([(await store.syncState(id(APP)))?.status, (await store.syncState(id(APP)))?.error], ["failed", "import failed"]);
  });
}

test("the snapshot source reads only a directory whose metadata names the repository's owner", async () => {
  const snap = setup();
  const src = snapshotSource(snap);
  assert.equal(await src.covers(APP), true);
  assert.equal(await src.covers("example.test/other/app"), false, "same name, other owner");
  assert.equal(await src.covers("example.test/acme/.."), false);
  assert.equal(await src.covers("app"), false);
  const numbers: number[] = [];
  for await (const d of src.pulls(APP, new Date("2025-01-03T00:00:00Z"))) if (!("skipped" in d)) numbers.push(d.number);
  assert.deepEqual(numbers, [6]);
});

// ---- unlinked-commit fallback (S56, D125) ---------------------------------------------------------------------------

/** A repository of `n` empty commits named c0..c(n-1) (c(n-1) is head), for the 50-probe cap. */
function chain(n: number) {
  const dir = tmp("falkon-chain-");
  const git = (...a: string[]) => execFileSync("git", ["-c", "commit.gpgsign=false", ...a], { cwd: dir, env, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  for (let i = 0; i < n; i++) git("commit", "-q", "--allow-empty", "-m", `c${i}`);
  return { dir, head: git("rev-parse", "HEAD"), shas: git("rev-list", "HEAD").split("\n") /* newest first */ };
}

for (const [label, make, skip] of variants) {
  const D = (n: number) => new Date(`2025-03-0${n}T00:00:00Z`);
  const rate = new RateLimited(new Date("2030-01-01T00:00:00Z"));
  /** Pull requests 1..n in the store (no merge shas); `answer` maps a sha to pull request numbers, or throws. */
  const probing = (n: number, answer: (sha: string, k: number) => number[]) => {
    const asked: string[] = [];
    const source: DiscussionSource = {
      covers: async () => true,
      async *pulls() { for (let i = 1; i <= n; i++) yield pr(i, { updatedAt: D(i), mergeCommitSha: null }); },
      commitsSince: new Date("2000-01-01T00:00:00Z"),
      commitPulls: async (_r, sha) => { asked.push(sha); return answer(sha, asked.length); },
    };
    return { source, asked };
  };
  const apiLinks = async (store: ProvenanceStore, n: number) =>
    (await store.links(SET, { kind: "pr", repo: APP, number: n })).links.filter((l) => l.source === "commit-pulls-api").map((l) => l.fromRef).sort();
  const target = (id: (n: string) => number, c: { dir: string; head: string } = g) => ({ id: id(APP), name: APP, dir: c.dir, head: c.head });
  const log = (dir: string) => execFileSync("git", ["rev-list", "--all"], { cwd: dir, encoding: "utf8" }).trim().split("\n");

  test(`${label}: a rebase-merged pull request: every commit gains a verified link once, and the next recompute keeps it`, { skip }, async () => {
    const { store, id } = await make(SET);
    const rebased = new Set([g.r1, g.r2]);
    const { source, asked } = probing(5, (sha) => (rebased.has(sha) ? [5] : []));
    await importDiscussions(store, source, target(id), KEYS);
    assert.deepEqual(await apiLinks(store, 5), [g.r1, g.r2].sort());
    const l = (await store.links(SET, { kind: "commit", sha: g.r1 })).links;
    assert.deepEqual(l.map((x) => [x.toRef, x.source, x.verified]), [["5", "commit-pulls-api", true]], "visible without the unverified flag");
    const again = await importDiscussions(store, source, target(id), KEYS); // imports #5 again at the cursor: links recomputed
    assert.equal(again?.commitLinks, 4, "the subject rules only; api links are not part of the recompute");
    assert.deepEqual(await apiLinks(store, 5), [g.r1, g.r2].sort(), "api links survive the recompute");
    assert.equal(asked.length, new Set(asked).size, "no commit asked twice");
    assert.ok(asked.every((s) => log(g.dir).includes(s)));
    for (const s of [g.forced, g.stale]) assert.ok(!asked.includes(s), "a commit not on the indexed head is never probed");
  });

  test(`${label}: a commit with no pull request is probed once; one with several links to all the stored ones; one outside the store is dropped`, { skip }, async () => {
    const { store, id } = await make(SET);
    const { source, asked } = probing(3, (sha) => (sha === g.r1 ? [2, 3, 999] : sha === g.n99 ? [999] : []));
    await importDiscussions(store, source, target(id), KEYS);
    await importDiscussions(store, source, target(id), KEYS);
    await importDiscussions(store, source, target(id), KEYS);
    assert.deepEqual((await store.links(SET, { kind: "commit", sha: g.r1 })).links.map((x) => x.toRef), ["2", "3"]);
    assert.deepEqual((await store.links(SET, { kind: "commit", sha: g.n99 }, { unverified: true })).links, [], "pull request 999 is not in the store");
    assert.equal(asked.filter((s) => s === g.r2).length, 1, "a commit with no pull request is asked once");
    assert.equal(asked.filter((s) => s === g.n99).length, 1);
    assert.equal(asked.length, new Set(asked).size);
  });

  test(`${label}: at most 50 probes a run, newest first; the rest wait for the next runs`, { skip }, async () => {
    const { store, id } = await make(SET);
    const c = chain(60);
    const { source, asked } = probing(1, () => []);
    await importDiscussions(store, source, target(id, c), KEYS);
    assert.deepEqual(asked, c.shas.slice(0, 50));
    assert.equal((await store.syncState(id(APP)))?.headCommit, null, "unfinished: the next run recomputes and goes on");
    await importDiscussions(store, source, target(id, c), KEYS);
    assert.deepEqual(asked.slice(50), c.shas.slice(50));
    assert.equal((await store.syncState(id(APP)))?.headCommit, c.head);
    await importDiscussions(store, source, target(id, c), KEYS);
    assert.equal(asked.length, 60);
  });

  test(`${label}: commits older than the source's window are not probed`, { skip }, async () => {
    const { store, id } = await make(SET);
    const c = chain(3);
    const { source, asked } = probing(1, () => []);
    source.commitsSince = new Date(Date.now() + 86_400_000);
    await importDiscussions(store, source, target(id, c), KEYS);
    assert.deepEqual(asked, []);
  });

  test(`${label}: the rate limit mid-probing yields; the probes so far are kept and the rest resume`, { skip }, async () => {
    const { store, id } = await make(SET);
    const c = chain(5);
    let limited = true;
    const { source, asked } = probing(1, (_s, k) => { if (limited && k === 3) throw rate; return k === 1 ? [1] : []; });
    const r = await importDiscussions(store, source, target(id, c), KEYS);
    assert.equal(r?.commitLinks, undefined);
    const s = await store.syncState(id(APP));
    assert.deepEqual([s?.status, s?.waitUntil, s?.error], ["waiting", rate.resetAt, null]);
    assert.deepEqual((await store.probedCommits(id(APP), c.shas)).sort(), c.shas.slice(0, 2).sort(), "the two answered probes are saved");
    limited = false;
    await importDiscussions(store, source, target(id, c), KEYS);
    assert.deepEqual(asked, [...c.shas.slice(0, 3), ...c.shas.slice(2)], "the two answered probes are not repeated; the limited one is asked again");
    assert.equal((await store.syncState(id(APP)))?.status, "ok");
    assert.deepEqual(await apiLinks(store, 1), [c.shas[0]!], "the first probe's link is kept");
  });

  test(`${label}: a commit GitHub does not know (answered []) is saved as probed, does not block the commits behind it, and is not asked again`, { skip }, async () => {
    const { store, id } = await make(SET);
    const c = chain(4);
    const { source, asked } = probing(1, () => []); // what commitPulls returns for a 404 or 422
    await importDiscussions(store, source, target(id, c), KEYS);
    assert.deepEqual(asked, c.shas, "every commit behind the first was asked in the same run");
    assert.equal((await store.syncState(id(APP)))?.headCommit, c.head);
    await importDiscussions(store, source, target(id, c), KEYS);
    assert.equal(asked.length, 4);
  });

  test(`${label}: no access on a probe stops probing without failing the sync; any other error does too, with a fixed message`, { skip }, async () => {
    const { store, id } = await make(SET);
    const c = chain(5);
    const denied = probing(1, () => { throw new NoAccess(); });
    const r = await importDiscussions(store, denied.source, target(id, c), KEYS);
    assert.equal(denied.asked.length, 1, "probing stopped");
    let s = await store.syncState(id(APP));
    assert.deepEqual([s?.status, s?.error, s?.access, s?.headCommit, r?.imported], ["ok", null, "ok", c.head, 1]);
    assert.equal(await store.getDiscussion(SET, APP, 1).then((d) => !!d && !("gap" in d)), true);
    const broken = probing(1, () => { throw new Error("GitHub said: secret"); });
    await importDiscussions(store, broken.source, target(id, c), KEYS);
    assert.equal(broken.asked.length, 1);
    s = await store.syncState(id(APP));
    assert.deepEqual([s?.status, s?.error, s?.headCommit], ["ok", "commit probe failed", null]);
  });
}
