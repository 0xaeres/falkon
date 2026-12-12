import { test } from "node:test";
import assert from "node:assert/strict";
import { indexFingerprint, shouldSkipIndex, type FingerprintInputs } from "./indexFingerprint";

const base: FingerprintInputs = {
  revisions: { "refs/heads/main": "aaa", "refs/tags/v1": "bbb" },
  head: "main",
  settings: { maxFileSize: 100, maxTrigramCount: 5, alwaysIndex: "*.sql" },
  repo: { name: "github.com/a/b", displayName: "B", webUrl: "https://x/b", isFork: false, isArchived: false, isPublic: true },
};
const fp = (o: Partial<FingerprintInputs> = {}) => indexFingerprint({ ...base, ...o });

test("fingerprint: same inputs equal, key order irrelevant", () => {
  assert.equal(fp(), fp());
  assert.equal(fp({ revisions: { "refs/tags/v1": "bbb", "refs/heads/main": "aaa" } }), fp());
});

test("fingerprint: each input change differs", () => {
  const differs = (o: Partial<FingerprintInputs>) => assert.notEqual(fp(o), fp(), JSON.stringify(o));
  differs({ revisions: { ...base.revisions, "refs/heads/main": "ccc" } }); // new commit or rewritten ref
  differs({ revisions: { "refs/heads/main": "aaa" } }); // selected ref removed
  differs({ revisions: { ...base.revisions, "refs/tags/v1": null } }); // selected ref missing
  differs({ head: "dev" });
  differs({ settings: { ...base.settings, maxFileSize: 101 } });
  differs({ settings: { ...base.settings, maxTrigramCount: 6 } });
  differs({ settings: { ...base.settings, alwaysIndex: "" } });
  for (const k of ["isFork", "isArchived", "isPublic"] as const) differs({ repo: { ...base.repo, [k]: !base.repo[k] } });
  differs({ repo: { ...base.repo, name: "github.com/a/c" } });
  differs({ repo: { ...base.repo, displayName: null } });
  differs({ repo: { ...base.repo, webUrl: null } });
});

test("fingerprint: missing ref differs from a ref literally named missing", () => {
  assert.notEqual(fp({ revisions: { "refs/heads/main": null } }), fp({ revisions: { "refs/heads/main": "missing" } }));
});

const ok = { stored: fp(), current: fp(), previousStatus: "INDEXED", hasShards: true };
test("skip: unchanged + INDEXED + shards", () => assert.equal(shouldSkipIndex(ok), true));
test("skip: new commit indexes", () => assert.equal(shouldSkipIndex({ ...ok, current: fp({ revisions: { ...base.revisions, "refs/heads/main": "zzz" } }) }), false));
test("skip: missing shard indexes", () => assert.equal(shouldSkipIndex({ ...ok, hasShards: false }), false));
test("skip: previous FAILED indexes", () => assert.equal(shouldSkipIndex({ ...ok, previousStatus: "FAILED" }), false));
test("skip: previous SYNCING/PENDING indexes", () => {
  for (const s of ["SYNCING", "PENDING"]) assert.equal(shouldSkipIndex({ ...ok, previousStatus: s }), false);
});
test("skip: null stored fingerprint indexes", () => assert.equal(shouldSkipIndex({ ...ok, stored: null }), false));
test("skip: changed config indexes", () => assert.equal(shouldSkipIndex({ ...ok, current: fp({ settings: { ...base.settings, maxFileSize: 1 } }) }), false));
