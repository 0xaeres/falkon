import assert from "node:assert/strict";
import test from "node:test";
import type { Product, Repository, Status } from "@falkon/contracts";
import { healthLine } from "../src/components/layout/nav";
import { gaveUp, health } from "../src/features/status/health";
import { seedProducts } from "./mock-fixtures";

const NOW = Date.parse("2026-12-25T10:00:00Z");
const base: Status = {
  productId: "payments-platform", verdict: "Current", sentence: "", generation: "g-1", generationAt: NOW - 6 * 60_000, nextGeneration: null,
  build: "idle", stage: 4, progress: 100, sync: "current", gaps: [], scenario: "current",
};
type State = NonNullable<Repository["state"]>;
const [seed] = seedProducts;
const product = (...states: State[]): Product => ({
  ...seed,
  host: "github.acme.internal",
  repositories: states.map((state, i) => ({ ...seed.repositories[0], id: `h/o/repo-${i}`, name: `repo-${i}`, state, revision: state === "indexed" || state === "failed" ? "abc1234" : "" })),
});
const never = (p: Product): Product => ({ ...p, repositories: p.repositories.map((r) => ({ ...r, revision: "" })) });
const broken: Partial<Status> = { scenario: "failed", sync: "failed" };
const none: Partial<Status> = { generation: null, generationAt: null };

/** Every state the engine or the contract can send: Product, status, then headline, main action and sidebar line. */
const STATES: [string, Product, Partial<Status>, RegExp, "ask" | "retry" | "settings", RegExp][] = [
  ["first build", product("indexing", "pending"), { ...none, scenario: "building", build: "building" }, /reading your code/i, "ask", /^Reading 0 of 2 repositories$/],
  ["updating with an index", product("indexed", "indexing"), { scenario: "updating", build: "building" }, /catching up/, "ask", /^Updating, 6 min ago$/],
  ["up to date", product("indexed", "indexed"), {}, /^Answers are up to date$/, "ask", /^Up to date, 6 min ago$/],
  ["pinned revisions", product("indexed"), { sync: "pinned" }, /^Answers are up to date$/, "ask", /^Up to date/],
  ["behind", product("indexed", "indexed"), { scenario: "behind" }, /behind the latest code/, "ask", /^Behind, 6 min ago$/],
  ["partly behind", product("indexed", "indexed"), { scenario: "partly-behind" }, /may be behind/, "ask", /^Partly behind/],
  ["one repository failed", product("indexed", "failed"), broken, /^repo-1 stopped updating$/, "retry", /^1 repository needs you$/],
  ["one repository never read", never(product("indexed", "failed")), broken, /couldn’t read repo-1/, "retry", /^1 repository needs you$/],
  ["several failed", product("indexed", "failed", "failed"), broken, /^2 repositories stopped updating$/, "retry", /^2 repositories need you$/],
  ["every repository failed", product("failed", "failed"), { ...broken, ...none, build: "failed" }, /couldn’t read your code/, "retry", /^2 repositories need you$/],
  ["connection failed", product("indexed", "indexed"), broken, /^Your code stopped updating$/, "retry", /^Last sync failed$/],
  ["connection failed on the first sync", product("pending", "pending"), { ...broken, ...none, build: "building" }, /couldn’t read your code/, "retry", /^Last sync failed$/],
  ["build failed without an index", product("pending"), { ...none, build: "failed" }, /couldn’t read your code/, "retry", /^Indexing failed$/],
  ["build failed with an earlier index", product("indexed"), { build: "failed" }, /latest update failed/, "retry", /^Indexing failed$/],
  ["everything skipped", product("skipped", "skipped"), { ...broken, ...none, build: "failed" }, /nothing to read/, "retry", /^Nothing to read$/],
  ["no repositories", product(), { ...none, scenario: "building" }, /No repositories/, "settings", /^Nothing to read$/],
  ["no generation time", product("indexed"), { generationAt: null }, /^Answers are up to date$/, "ask", /^Up to date$/],
  ["some skipped", product("indexed", "skipped"), {}, /^Answers are up to date$/, "ask", /^Up to date/],
];

for (const [name, p, over, headline, action, line] of STATES)
  test(`${name}: a plain sentence, one next action, and the sidebar agrees`, () => {
    const status = { ...base, ...over };
    const h = health(p, status, NOW);
    assert.match(h.headline, headline);
    assert.equal(h.action?.kind, action);
    assert.ok(h.detail.length > 20 && !/g-1|undefined|null/.test(h.detail), h.detail);
    const side = healthLine(p, status, NOW);
    assert.deepEqual(side, { tone: h.tone, text: h.short });
    assert.match(side.text, line);
    assert.equal(side.tone === "green", h.headline === "Answers are up to date");
    // Stopped states say what still works and what does not.
    assert.equal(!!h.works && !!h.fails, action === "retry" || action === "settings", name);
  });

test("a failure never states a cause, only what is worth checking", () => {
  const h = health(product("indexed", "indexed"), { ...base, ...broken }, NOW);
  assert.match(h.detail, /github\.acme\.internal/);
  assert.match(h.detail, /Worth checking/);
  assert.doesNotMatch(h.detail, /refused|expired|invalid/i);
});

test("an earlier index keeps answering; without one nothing does", () => {
  assert.match(health(product("indexed", "failed"), { ...base, ...broken }, NOW).works!, /Asking and search/);
  assert.match(health(product("failed"), { ...base, ...broken, ...none, build: "failed" }, NOW).works!, /^Nothing right now/);
});

test("the age is left out when there is no generation time, and skipped repositories are counted", () => {
  assert.doesNotMatch(health(product("indexed"), { ...base, generationAt: null }, NOW).detail, /ago|just now/);
  assert.match(health(product("indexed", "skipped"), base, NOW).detail, /1 of 2 repositories.*1 was skipped/);
});

test("a status newer than the Product still names the failed repository", () => {
  const stale = product("indexed", "indexed");
  const h = health(stale, { ...base, ...broken, gaps: [{ count: 1, title: "Repository failed to sync", detail: "h/o/repo-1" }] }, NOW);
  assert.equal(h.headline, "repo-1 stopped updating");
});

test("testers get no Try again or repository choice: ask when there is something to ask, else nothing", () => {
  for (const [, p, over] of STATES) {
    const status = { ...base, ...over };
    const h = health(p, status, NOW, true);
    assert.ok(!h.action || h.action.kind === "ask");
    if (!status.generation && health(p, status, NOW).action?.kind !== "ask") assert.equal(h.action, null);
  }
  assert.match(health(product("failed"), { ...base, ...broken }, NOW, true).detail, /whoever runs Falkon/);
});

test("the token repair is the next step when nothing could be read, and beside Try again when one repository failed", () => {
  const repair = (p: Product, over: Partial<Status>, tester = false) => health(p, { ...base, ...over }, NOW, tester).repair;
  assert.equal(repair(product("indexed", "indexed"), broken), "main"); // the connection failed
  assert.equal(repair(product("failed", "failed"), { ...broken, ...none, build: "failed" }), "main");
  assert.equal(repair(product("failed"), broken), "main"); // the only repository is every repository
  assert.equal(repair(product("skipped", "skipped"), broken), "main");
  assert.equal(repair(product("indexed", "failed"), broken), "beside");
  assert.equal(repair(product("indexed", "failed", "failed"), broken), "beside");
  // No sync failed: a new token would repair nothing.
  assert.equal(repair(product("indexed"), {}), undefined);
  assert.equal(repair(product("indexed"), { build: "failed" }), undefined);
  assert.equal(repair(product("skipped"), {}), undefined);
  // Not for testers, a plain git connection, or a Product without a connection of its own.
  assert.equal(repair(product("indexed"), broken, true), undefined);
  assert.equal(repair({ ...product("indexed"), provider: "git" }, broken), undefined);
  assert.equal(repair({ ...product("indexed"), connectionId: undefined }, broken), undefined);
});

test("giving up names what still fails: one repository, some, all, or the build", () => {
  const said = (p: Product, over: Partial<Status>) => gaveUp(p, { ...base, ...over });
  const still = (what: string) => `Falkon has not reported a new result yet, and ${what}. This page keeps showing the current state.`;
  assert.equal(said(product("indexed", "indexed", "indexed", "failed"), broken), still("repo-3 still could not be read"));
  assert.equal(said(product("indexed", "failed", "failed"), broken), still("2 repositories still could not be read"));
  assert.equal(said(product("failed", "failed"), broken), still("your repositories still could not be read"));
  assert.equal(said(product("indexed"), { build: "failed" }), still("the last indexing run still shows as failed"));
  assert.equal(said(product("indexed"), broken), still("the last sync still shows as failed"));
  assert.equal(said(product("skipped"), broken), still("there is still nothing to read"));
  const calm = "Falkon has not reported a result yet. This page keeps showing the current state.";
  assert.equal(said(product("indexed"), {}), calm);
  assert.equal(gaveUp(product("indexed"), undefined), calm);
});
