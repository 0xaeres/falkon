import { test, before, after } from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { knowledgeBaseSchema, memorySignals } from "@falkon/shared";
import { createAdminApp } from "./admin";
import { ConnectionService, type CodeHost } from "./connections";
import { fakeEngineDb } from "./fakeEngineDb";
import { ProductEvents } from "./events";
import { ThreadService } from "./threads";
import { UiProductService } from "./ui";

process.env.FALKON_SECRET_KEY = Buffer.alloc(32, 3).toString("base64");
const TOKEN = "t".repeat(40);
const hostCalls = { repos: 0, branches: 0 };
const host: CodeHost = {
  async check() {
    return { scopes: ["repo"] };
  },
  async branches() {
    hostCalls.branches++;
    return { names: ["main"], cut: false };
  },
  async repos() {
    hostCalls.repos++;
    return [
      { full_name: "acme/app", default_branch: "main", pushed_at: "2026-10-19T10:00:00Z" },
      { full_name: "acme/lib", default_branch: "trunk", pushed_at: "2026-10-18T10:00:00Z" },
      { full_name: "other/tool", default_branch: "main", pushed_at: null },
    ];
  },
};

const engine = fakeEngineDb();
const signals = memorySignals();
const sent = { changed: 0, request: 0 };
signals.onChanged(() => sent.changed++);
signals.onRequest(() => sent.request++);
let clock = 0; // the service's knowledge-config cache clock; tests advance it past the 30 s TTL to re-read the config file
let admin: INestApplication;
let base: string;
before(async () => {
  const connections = new ConnectionService(engine.db as never, host);
  const ui = new UiProductService(engine.db, connections, () => clock, undefined, signals);
  const threads = new ThreadService(engine.db, ui, signals);
  admin = await createAdminApp(TOKEN, {}, connections, ui, threads, undefined, undefined, new ProductEvents(ui, threads, signals));
  await admin.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(admin.getHttpServer().address() as AddressInfo).port}`;
});
after(() => admin.close());

async function call(method: string, p: string, body?: unknown, auth = true) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { ...(auth ? { authorization: `Bearer ${TOKEN}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : undefined };
}
type J = Record<string, any>;
const APP = "github.com/acme/app";
const LIB = "github.com/acme/lib";
const TOOL = "github.com/other/tool";
const DEFAULT: Record<string, string> = { [LIB]: "trunk" }; // the listing's default branches; every other repo is main
const pick = (...ids: string[]) => ids.map((id) => ({ id, branch: DEFAULT[id] ?? "main" }));
const on = (id: string, branch: string) => ({ id, branch });
const setup = (connectionId: string, id: string, ids: string[]) => ({ id, name: `${id} team`, provider: "github", host: "github.com", connectionId, repositories: pick(...ids) });
const connectionRow = (credentialId: string) => engine.connections.find((c) => c.credentialId === credentialId)!;
const reposOf = (credentialId: string) => connectionRow(credentialId).config.repos as string[];
const index = (name: string, over: J = {}) => {
  const row = engine.repos.find((r) => r.name === name) ?? engine.addRepo(name);
  Object.assign(row, { status: "INDEXED", headCommit: `${name.slice(-3)}abcdef012`, lastIndexedAt: new Date(), pushedAt: new Date(Date.now() - 60_000), ...over });
};

let cid: string;

test("create a connection, list its repositories, create a Product: status is building and the connection is asked to sync", async () => {
  cid = (await call("POST", "/connections", { provider: "github", method: "token", host: "https://github.com", token: "ghp_demo" })).json.id;
  const listed = (await call("GET", `/connections/${cid}/repositories`)).json as J[];
  assert.deepEqual(listed.map((r) => r.id), [APP, LIB, TOOL]);

  const created = await call("POST", "/ui/products", setup(cid, "alpha", [APP, LIB]));
  assert.equal(created.status, 201);
  assert.deepEqual([created.json.id, created.json.name, created.json.initials, created.json.provider, created.json.host, created.json.scenario, created.json.activeGeneration, created.json.connectionId], ["alpha", "alpha team", "AT", "github", "github.com", "building", null, cid]);
  assert.deepEqual(created.json.repositories.map((r: J) => [r.id, r.name, r.organization, r.revision]), [[APP, "app", "acme", ""], [LIB, "lib", "acme", ""]]);
  assert.deepEqual(reposOf(cid), ["acme/app", "acme/lib"]);
  assert.ok(connectionRow(cid).syncRequestedAt instanceof Date);
  const row = engine.product.rows.find((p) => p.slug === "alpha")!;
  assert.deepEqual([row.definition, row.repoNames, (row as J).connectionId], [{ include: [APP, LIB] }, [], connectionRow(cid).id]);

  const status = (await call("GET", "/ui/products/alpha/status")).json;
  assert.deepEqual([status.scenario, status.build, status.generation, status.sentence, status.progress, status.sync], ["building", "building", null, "Indexing 0 of 2 repositories.", 0, "current"]);
  assert.ok(typeof created.json.queuedAt === "number");
});

test("Repo rows that already exist resolve repoNames at create time", async () => {
  engine.addRepo(TOOL);
  await call("POST", "/ui/products", setup(cid, "pre", [TOOL]));
  assert.deepEqual(engine.product.rows.find((p) => p.slug === "pre")!.repoNames, [TOOL]);
  engine.product.rows.splice(engine.product.rows.findIndex((p) => p.slug === "pre"), 1);
  engine.repos.splice(0, engine.repos.length);
});

test("once the backend has indexed every repo, the status is current", async () => {
  connectionRow(cid).syncRequestedAt = null;
  index(APP);
  index(LIB);
  const s = (await call("GET", "/ui/products/alpha/status")).json;
  assert.deepEqual([s.scenario, s.build, s.stage, s.progress, s.verdict, s.nextGeneration], ["current", "idle", 4, 100, "Current", null]);
  assert.match(s.generation, /^g-[0-9a-f]{6}$/);
  const p = (await call("GET", "/ui/products/alpha")).json;
  assert.deepEqual([p.scenario, p.activeGeneration, p.repositories[0].revision, p.repositories[0].branch, p.repositories[1].branch], ["current", s.generation, "appabcd", "main", "main"]);
  assert.equal((await call("GET", "/ui/products")).json.length, 1);
});

test("retry marks the connection and only the failed repos; the status is the reply", async () => {
  index(LIB, { status: "FAILED", error: "RAW PROVIDER TEXT", lastIndexedAt: null });
  const failed = (await call("GET", "/ui/products/alpha/status")).json;
  assert.deepEqual([failed.scenario, failed.sync, failed.gaps], ["failed", "failed", [{ count: 1, title: "Repository failed to sync", detail: LIB }]]);
  assert.equal(JSON.stringify(failed).includes("RAW PROVIDER TEXT"), false);

  const r = await call("POST", "/ui/products/alpha/sync", { action: "retry" });
  assert.equal(r.status, 201);
  assert.equal(r.json.productId, "alpha");
  assert.ok(connectionRow(cid).syncRequestedAt instanceof Date);
  assert.ok(engine.repos.find((x) => x.name === LIB)!.indexRequestedAt instanceof Date);
  assert.equal(engine.repos.find((x) => x.name === APP)!.indexRequestedAt, null);
  assert.equal((await call("POST", "/ui/products/alpha/sync", { action: "dismiss" })).status, 400);
  assert.equal((await call("POST", "/ui/products/nope/sync", { action: "retry" })).status, 404);
  index(LIB);
});

test("edit changes the connection's repos union; editing one Product never removes a repo another uses", async () => {
  assert.equal((await call("POST", "/ui/products", setup(cid, "beta", [LIB, TOOL]))).status, 201);
  assert.deepEqual(reposOf(cid), ["acme/app", "acme/lib", "other/tool"]);

  connectionRow(cid).syncRequestedAt = null;
  const edited = await call("PATCH", "/ui/products/alpha", { name: "Alpha renamed", repositories: pick(APP) });
  assert.equal(edited.status, 200);
  assert.deepEqual([edited.json.id, edited.json.name, edited.json.repositories.map((r: J) => r.id)], ["alpha", "Alpha renamed", [APP]]);
  assert.deepEqual(reposOf(cid), ["acme/app", "acme/lib", "other/tool"], "lib stays for beta");
  assert.ok(connectionRow(cid).syncRequestedAt instanceof Date);
  assert.deepEqual(engine.product.rows.find((p) => p.slug === "alpha")!.definition, { include: [APP] });

  await call("PATCH", "/ui/products/beta", { name: "beta team", repositories: pick(TOOL) });
  assert.deepEqual(reposOf(cid), ["acme/app", "other/tool"], "lib is dropped once no Product uses it");
  assert.equal((await call("PATCH", "/ui/products/alpha", { name: "x", repositories: pick("github.com/acme/missing") })).status, 400);
  assert.deepEqual(reposOf(cid), ["acme/app", "other/tool"], "a rejected edit changes nothing");
});

test("a Product with no connection is listed and read (host from its first repo), but PATCH is 409; a slug conflict is 409", async () => {
  engine.addRepo("ghe.example.com/team/svc", { status: "INDEXED", headCommit: "abc1234def", lastIndexedAt: new Date(), pushedAt: null });
  await engine.product.create({ data: { slug: "core", name: "core", definition: { include: ["ghe.example.com/team/svc"] }, repoNames: ["ghe.example.com/team/svc"] } });
  const core = (await call("GET", "/ui/products/core")).json;
  assert.deepEqual([core.provider, core.host, core.connectionId, core.scenario, core.repositories.map((r: J) => r.id)], ["github-enterprise", "ghe.example.com", undefined, "current", ["ghe.example.com/team/svc"]]);
  const patch = await call("PATCH", "/ui/products/core", { name: "core", repositories: pick(APP) });
  assert.deepEqual([patch.status, patch.json.errorCode], [409, "NO_CONNECTION"]);
  assert.equal(engine.product.rows.find((p) => p.slug === "core")!.name, "core");
  const dup = await call("POST", "/ui/products", setup(cid, "core", [APP]));
  assert.deepEqual([dup.status, dup.json.errorCode], [409, "ALREADY_EXISTS"]);
  assert.ok((await call("GET", "/ui/products")).json.some((p: J) => p.id === "core"));
});

test("a Product with no connection over generic-git repos (bare host, not a url) lists without error", async () => {
  engine.addRepo("fixtures.test/atlas", { status: "INDEXED", headCommit: "abc1234def", lastIndexedAt: new Date(), external_codeHostUrl: "fixtures.test", external_codeHostType: "genericGitHost" });
  await engine.product.create({ data: { slug: "gitonly", name: "gitonly", definition: { include: ["fixtures.test/atlas"] }, repoNames: ["fixtures.test/atlas"] } });
  const r = await call("GET", "/ui/products/gitonly");
  assert.deepEqual([r.status, r.json.host, r.json.provider], [200, "fixtures.test", "git"]);
  assert.equal((await call("GET", "/ui/products")).status, 200);
});

test("create validation: unknown connection, repo outside the listing, duplicates, extra keys, bad slug", async () => {
  const before = engine.product.rows.length;
  assert.equal((await call("POST", "/ui/products", setup("zzzzzzzzzzzzzzzzzzzzzz", "x1", [APP]))).status, 404);
  assert.equal((await call("POST", "/ui/products", setup(cid, "x2", ["github.com/acme/missing"]))).status, 400);
  assert.equal((await call("POST", "/ui/products", setup(cid, "x3", [APP, APP]))).status, 400);
  assert.equal((await call("POST", "/ui/products", { ...setup(cid, "x4", [APP]), extra: 1 })).status, 400);
  assert.equal((await call("POST", "/ui/products", setup(cid, "Bad_Slug", [APP]))).status, 400);
  assert.equal((await call("POST", "/ui/products", { ...setup(cid, "x5", [APP]), repositories: [] })).status, 400);
  assert.equal(engine.product.rows.length, before);
  assert.equal((await call("GET", "/ui/products/Bad_Slug")).status, 404);
  assert.equal((await call("GET", "/ui/products/missing/status")).status, 404);
  assert.equal((await call("PATCH", "/ui/products/alpha", { name: "x", repositories: pick(APP), connectionId: cid })).status, 400, "edit takes no connectionId");
  assert.equal((await call("GET", "/ui/products", undefined, false)).status, 401);
});

test("route enumeration: the admin listener has exactly the S20a routes, the eight /ui/products routes, the event stream and the seven thread routes", () => {
  const router = (admin.getHttpAdapter().getInstance() as { router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] } }).router;
  const routes = router.stack.flatMap((l) => (l.route ? Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route!.path}`) : [])).sort();
  assert.deepEqual(routes, [
    "DELETE /connections/:id", "DELETE /ui/products/:slug", "DELETE /ui/products/:slug/threads/:id",
    "GET /connections", "GET /connections/:id/repositories", "GET /connections/:id/repositories/:org/:name/branches",
    "GET /ui/products", "GET /ui/products/:slug", "GET /ui/products/:slug/events", "GET /ui/products/:slug/status",
    "GET /ui/products/:slug/threads", "GET /ui/products/:slug/threads/:id", "GET /ui/products/:slug/threads/:id/stream",
    "PATCH /ui/products/:slug", "PATCH /ui/products/:slug/agent-tools",
    "POST /connections", "POST /ui/products", "POST /ui/products/:slug/sync",
    "POST /ui/products/:slug/threads", "POST /ui/products/:slug/threads/:id/messages", "POST /ui/products/:slug/threads/:id/stop",
    "PUT /connections/:id/token",
  ].sort());
});

test("other /ui paths and methods stay 404", async () => {
  for (const [method, p] of [["PUT", "/ui/products/alpha"], ["DELETE", "/ui/products/alpha/status"], ["GET", "/ui"], ["GET", "/ui/products/alpha/sync"], ["POST", "/ui/products/alpha"], ["GET", "/ui/products/alpha/status/x"], ["PATCH", "/ui/products"], ["PATCH", "/products/alpha"], ["PUT", "/ui/products/alpha/threads"], ["GET", "/ui/products/alpha/threads/x/messages"], ["POST", "/ui/products/alpha/threads/x"], ["PATCH", "/ui/products/alpha/threads/x"], ["GET", "/ui/products/alpha/threads/x/messages/y"], ["POST", "/ui/products/alpha/query"]] as const)
    assert.equal((await call(method, p, method === "GET" ? undefined : {})).status, 404, `${method} ${p}`);
});

test("status carries knowledge: off, no-model, then scan states from the latest scan (excluded and knowledge repos ignored, error text never leaked)", async () => {
  const cfg = path.join(mkdtempSync(path.join(tmpdir(), "kb-")), "config.json");
  process.env.CONFIG_PATH = cfg;
  const knowledgeOf = async (slug = "kbp") => ((clock += 31_000), (await call("GET", `/ui/products/${slug}/status`)).json.knowledge);
  const scan = (repoId: number, status: string, startedAt: number, error: string | null = null) => engine.scans.push({ id: engine.scans.length + 1, repoId, status, startedAt: new Date(startedAt), error });
  try {
    await call("POST", "/ui/products", setup(cid, "kbp", [TOOL]));
    index(TOOL, { kbScannedCommit: null });
    const tool = engine.repos.find((r) => r.name === TOOL)!;

    writeFileSync(cfg, JSON.stringify({ knowledgeBase: { enabled: false } }));
    assert.deepEqual(await knowledgeOf(), { state: "off" });

    writeFileSync(cfg, JSON.stringify({ knowledgeBase: { enabled: true } }));
    delete process.env.LLM_BASE_URL;
    assert.deepEqual(await knowledgeOf(), { state: "no-model", detail: "No model configured" });

    Object.assign(process.env, { LLM_BASE_URL: "http://llm.test", LLM_API_KEY: "k", LLM_MODEL: "m" });
    assert.equal((await knowledgeOf()).state, "pending", "indexed, never scanned");
    scan(tool.id, "SUCCEEDED", 1);
    tool.kbScannedCommit = tool.headCommit;
    assert.equal((await knowledgeOf()).state, "ready");
    scan(tool.id, "FAILED", 2, "SECRET provider error text");
    clock += 31_000;
    const failed = await call("GET", "/ui/products/kbp/status");
    assert.deepEqual(failed.json.knowledge, { state: "failed", detail: "Last scan failed" });
    assert.ok(!JSON.stringify(failed.json).includes("SECRET"));
    scan(tool.id, "SUCCEEDED", 3);
    assert.equal((await knowledgeOf()).state, "ready", "only the latest scan counts");
    tool.kbExcluded = true;
    scan(tool.id, "RUNNING", 4);
    assert.equal((await knowledgeOf()).state, "ready", "excluded repo ignored");
    tool.kbExcluded = false;
    assert.equal((await knowledgeOf()).state, "scanning");
    const know = engine.addRepo("github.com/other/tool-knowledge", { kind: "KNOWLEDGE" });
    scan(know.id, "FAILED", 5);
    scan(tool.id, "BUDGET_EXHAUSTED", 6);
    assert.equal((await knowledgeOf()).state, "budget-exhausted", "knowledge-kind repos are not members");

    // a Product with no connection gets it too: indexed at a head never scanned is pending, scanned at head is ready
    assert.equal((await knowledgeOf("gitonly")).state, "pending");
    engine.repos.find((r) => r.name === "fixtures.test/atlas")!.kbScannedCommit = "abc1234def";
    assert.equal((await knowledgeOf("gitonly")).state, "ready", "no scan row but scanned at head");
  } finally {
    delete process.env.CONFIG_PATH;
    for (const k of ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL"]) delete process.env[k];
  }
});

test("knowledge config is cached for 30 s, a failing load keeps the last value, and the config repos list limits the derivation", async () => {
  let now = 0;
  let calls = 0;
  let next: () => Promise<any> = async () => ({ enabled: true, repos: "all" });
  Object.assign(process.env, { LLM_BASE_URL: "http://llm.test", LLM_API_KEY: "k", LLM_MODEL: "m" });
  const svc = new UiProductService(engine.db, new ConnectionService(engine.db as never, host), () => now, () => (calls++, next()));
  const know = async () => (await svc.status("kbp")).knowledge!.state;
  try {
    const tool = engine.repos.find((r) => r.name === TOOL)!;
    tool.kbScannedCommit = "old"; // behind its head, no running/failed scan: pending when selected
    engine.scans.length = 0;
    assert.equal(await know(), "pending");
    next = async () => ({ enabled: false, repos: "all" });
    now = 29_999;
    assert.equal(await know(), "pending");
    assert.equal(calls, 1, "second call within the TTL does not reload");
    now = 30_000;
    assert.equal(await know(), "off");
    assert.equal(calls, 2, "reloads after the TTL");
    next = async () => { throw new Error("boom"); };
    now = 60_000;
    assert.equal(await know(), "off", "a throwing load keeps the last value");
    assert.equal(calls, 3);
    next = async () => ({ enabled: true, repos: ["github.com/nope/*"] });
    now = 90_000;
    assert.equal(await know(), "ready", "a repo the config does not select is never pending");
    next = async () => ({ enabled: true, repos: [TOOL] });
    now = 120_000;
    assert.equal(await know(), "pending");
  } finally {
    for (const k of ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL"]) delete process.env[k];
  }
  const fresh = new UiProductService(engine.db, new ConnectionService(engine.db as never, host), () => 0, async () => { throw new Error("never loaded"); });
  assert.equal((await fresh.status("kbp")).knowledge!.state, knowledgeBaseSchema.parse({}).enabled ? "no-model" : "off", "no value ever loaded: the schema default applies (no model env here)");
});

test("a member the connection's clean sync did not return is Skipped; before that sync it is only pending", async () => {
  const GONE = LIB; // listed by the code host, but the backend never made a Repo row for it
  engine.repos.splice(0, engine.repos.length);
  await call("POST", "/ui/products", setup(cid, "skp", [APP, GONE]));
  index(APP);
  const stateOf = async () => (await call("GET", "/ui/products/skp")).json.repositories.map((r: J) => [r.id, r.state]);
  assert.deepEqual(await stateOf(), [[APP, "indexed"], [GONE, "pending"]], "no sync since the Product was saved");
  Object.assign(connectionRow(cid), { syncedAt: new Date(Date.now() + 60_000), syncError: null, syncRequestedAt: null });
  assert.deepEqual(await stateOf(), [[APP, "indexed"], [GONE, "skipped"]]);
  const s = (await call("GET", "/ui/products/skp/status")).json;
  assert.deepEqual([s.scenario, s.sentence, s.gaps], ["current", `Answers use ${s.generation} from the latest revision of all 1 repository.`, [{ count: 1, title: "Repository skipped", detail: GONE }]]);
  connectionRow(cid).syncedAt = null;
});

test("writes publish: request for what the worker claims, changed for what a status or list shows, nothing for reads or refused writes", async () => {
  const seen = () => [sent.changed, sent.request];
  const step = async (run: () => Promise<unknown>) => {
    const [c, r] = seen();
    await run();
    return [sent.changed - c, sent.request - r];
  };
  assert.deepEqual(await step(() => call("POST", "/ui/products", setup(cid, "sig", [APP]))), [1, 1], "create");
  assert.deepEqual(await step(() => call("PATCH", "/ui/products/sig", { name: "sig 2", repositories: pick(APP, LIB) })), [1, 1], "edit");
  assert.deepEqual(await step(() => call("POST", "/ui/products/sig/sync", { action: "retry" })), [1, 1], "sync");
  assert.deepEqual(await step(() => call("PATCH", "/ui/products/sig", { name: "x", repositories: pick("github.com/acme/missing") })), [0, 0], "refused edit");
  assert.deepEqual(await step(() => call("GET", "/ui/products/sig/status")), [0, 0], "read");
  let id = "";
  assert.deepEqual(await step(async () => (id = (await call("POST", "/ui/products/sig/threads")).json.id)), [1, 0], "thread created");
  assert.deepEqual(await step(() => call("DELETE", "/ui/products/sig/threads/nope")), [0, 0], "unknown thread");
  assert.deepEqual(await step(() => call("DELETE", `/ui/products/sig/threads/${id}`)), [1, 0], "thread deleted");
});

test("with no signal transport wired, writes still succeed (the default signals reach nobody)", async () => {
  const svc = new UiProductService(engine.db, new ConnectionService(engine.db as never, host), () => 0);
  await assert.doesNotReject(svc.sync("sig"));
});

test("DELETE /ui/products/:slug removes an api Product and its chats and narrows the connection's repos to the remaining Products' union", async () => {
  const c2 = (await call("POST", "/connections", { provider: "github", method: "token", host: "https://github.com", token: "ghp_del" })).json.id;
  await call("POST", "/ui/products", setup(c2, "del1", [APP, LIB]));
  await call("POST", "/ui/products", setup(c2, "del2", [LIB]));
  const chat = (productId: string) => engine.chats.push({ id: `${productId}-${engine.chats.length}`, productId, messages: [], createdBy: "ui", visibility: "PRIVATE", name: null, createdAt: new Date(), updatedAt: new Date() });
  chat("del1"); chat("del1"); chat("del2");
  assert.deepEqual(reposOf(c2), ["acme/app", "acme/lib"]);
  connectionRow(c2).syncRequestedAt = null;
  const [changed, request] = [sent.changed, sent.request];

  assert.equal((await call("DELETE", "/ui/products/del1")).status, 204);
  assert.equal(engine.product.rows.some((p) => p.slug === "del1"), false);
  assert.deepEqual(engine.chats.map((c) => c.productId).filter((id) => id.startsWith("del")), ["del2"], "only the deleted Product's chats go");
  assert.deepEqual(reposOf(c2), ["acme/lib"], "lib is shared with del2 and stays; app is dropped");
  assert.ok(connectionRow(c2).syncRequestedAt instanceof Date);
  assert.deepEqual([sent.changed - changed, sent.request - request], [1, 1]);
  assert.equal((await call("GET", "/ui/products/del1")).status, 404);
  assert.equal((await call("POST", "/ui/products/del1/threads")).status, 404, "a deleted slug cannot get a new chat row");
  assert.equal((await call("DELETE", "/ui/products/del1")).status, 404, "repeat delete");

  assert.equal((await call("DELETE", "/ui/products/del2")).status, 204);
  assert.deepEqual(reposOf(c2), [], "the last Product leaves an empty list; the connection stays");
  assert.ok(connectionRow(c2), "connection kept");
});

test("DELETE /ui/products/:slug: a Product with no connection skips the connection step; unknown or malformed is 404", async () => {
  await engine.product.create({ data: { slug: "loose", name: "loose", connectionId: null, definition: { include: [] }, repoNames: [] } });
  engine.chats.push({ id: "loose-1", productId: "loose", messages: [], createdBy: "ui", visibility: "PRIVATE", name: null, createdAt: new Date(), updatedAt: new Date() });
  const before = structuredClone(engine.connections.map((c) => [c.config, c.syncRequestedAt]));
  assert.equal((await call("DELETE", "/ui/products/loose")).status, 204);
  assert.equal(engine.chats.some((c) => c.productId === "loose"), false);
  assert.deepEqual(engine.connections.map((c) => [c.config, c.syncRequestedAt]), before);

  assert.equal((await call("DELETE", "/ui/products/nope")).status, 404);
  assert.equal((await call("DELETE", "/ui/products/Bad_Slug")).status, 404);
  assert.equal((await call("DELETE", "/ui/products/del1", undefined, false)).status, 401);
});

// ---- branches (B2) -----------------------------------------------------------------------------------

test("a chosen branch is stored in the definition and the connection's repoBranches; only non-default entries count; toUiProduct reports it before the first index", async () => {
  const c = (await call("POST", "/connections", { provider: "github", method: "token", host: "https://github.com", token: "ghp_br" })).json.id;
  const body = { ...setup(c, "br1", []), repositories: [on(APP, "dev"), on(LIB, "trunk")] };
  const created = await call("POST", "/ui/products", body);
  assert.equal(created.status, 201);
  assert.deepEqual(engine.product.rows.find((p) => p.slug === "br1")!.definition, { include: [APP, LIB], branches: { [APP]: "dev" } }, "lib is on its default, so it is not stored");
  assert.deepEqual(connectionRow(c).config.repoBranches, { "acme/app": "dev" });
  assert.deepEqual(created.json.repositories.map((r: J) => [r.id, r.branch, r.branches]).slice(0, 1), [[APP, "dev", ["dev"]]]);
  assert.deepEqual((await call("GET", "/ui/products/br1")).json.repositories[0].branch, "dev");
  // a repository indexed on another branch than the one chosen still shows the chosen one
  index(APP, { defaultBranch: "main" });
  assert.equal((await call("GET", "/ui/products/br1")).json.repositories[0].branch, "dev");
  engine.repos.splice(0, engine.repos.length);
});

test("one tracked branch per repository: a clashing Product is 409 BRANCH_CONFLICT naming the repo and the branch in use; same branch and self re-save succeed; delete drops the branches", async () => {
  const c = connectionRow((await call("GET", "/connections")).json.at(-1).id).credentialId as string;
  const rows = () => engine.product.rows.length;
  const repoBranches = () => connectionRow(c).config.repoBranches;
  assert.equal((await call("PATCH", "/ui/products/br1", { name: "br1 team", repositories: [on(APP, "dev"), on(LIB, "trunk")] })).status, 200, "self re-save");
  const n = rows();
  for (const [slug, repo] of [["br2", on(APP, "main")], ["br2", on(APP, "other")], ["br2", on(LIB, "feat")]] as const) {
    const r = await call("POST", "/ui/products", { ...setup(c, slug, []), repositories: [repo] });
    assert.equal(r.status, 409, `${repo.id} ${repo.branch}`);
    assert.equal(r.json.errorCode, "BRANCH_CONFLICT");
    const [org, name] = repo.id.split("/").slice(1);
    assert.match(r.json.message, new RegExp(`${org}/${name}.*"${repo.id === APP ? "dev" : "trunk"}"`));
  }
  assert.deepEqual([rows(), repoBranches()], [n, { "acme/app": "dev" }], "refused creates leave no row and no config change");
  assert.equal((await call("POST", "/ui/products", { ...setup(c, "br2", []), repositories: [on(APP, "dev"), on(TOOL, "wip")] })).status, 201, "same branch as the other Product");
  assert.deepEqual(repoBranches(), { "acme/app": "dev", "other/tool": "wip" });
  assert.equal((await call("PATCH", "/ui/products/br1", { name: "br1 team", repositories: [on(APP, "main")] })).status, 409, "edit that clashes with br2");
  assert.deepEqual(engine.product.rows.find((p) => p.slug === "br1")!.definition, { include: [APP, LIB], branches: { [APP]: "dev" } });
  assert.equal((await call("PATCH", "/ui/products/br2", { name: "br2 team", repositories: [on(APP, "dev"), on(TOOL, "wip2")] })).status, 200, "br2 alone holds tool");
  assert.deepEqual(repoBranches(), { "acme/app": "dev", "other/tool": "wip2" });
  assert.equal((await call("DELETE", "/ui/products/br2")).status, 204);
  assert.deepEqual(repoBranches(), { "acme/app": "dev" }, "br2's branches leave the union");
  assert.equal((await call("PATCH", "/ui/products/br1", { name: "br1 team", repositories: [on(APP, "main")] })).status, 200, "nobody else holds app now");
  assert.deepEqual([repoBranches(), engine.product.rows.find((p) => p.slug === "br1")!.definition], [{}, { include: [APP] }]);
});

test("branch strings with control characters, over 100 characters or empty are 400 and store nothing; a repo outside the listing is 400 whatever its branch", async () => {
  const c = (await call("GET", "/connections")).json.at(-1).id as string;
  const n = engine.product.rows.length;
  for (const branch of ["a\nb", "a\u0000b", "tab\there", "x".repeat(101), ""]) {
    const r = await call("POST", "/ui/products", { ...setup(c, "bad1", []), repositories: [on(APP, branch)] });
    assert.equal(r.status, 400, JSON.stringify(branch));
  }
  assert.equal((await call("POST", "/ui/products", { ...setup(c, "bad1", []), repositories: [on("github.com/acme/missing", "dev")] })).status, 400);
  assert.equal((await call("POST", "/ui/products", { ...setup(c, "bad1", []), repositories: [on(TOOL, "x".repeat(100))] })).status, 201, "100 characters is allowed");
  assert.equal(engine.product.rows.length, n + 1);
  await call("DELETE", "/ui/products/bad1");
});

test("the products list and status routes make no code host call", async () => {
  const before = { ...hostCalls };
  await call("GET", "/ui/products");
  await call("GET", "/ui/products/alpha");
  await call("GET", "/ui/products/alpha/status");
  assert.deepEqual(hostCalls, before);
});

test("load selects repository columns, and payloads equal those built from full rows", async () => {
  const db = fakeEngineDb();
  const names = [APP, LIB, TOOL];
  await db.product.create({ data: { slug: "cols", name: "Cols", definition: { include: names }, repoNames: names } }); // no connection: the host comes from the first repo row
  const at = new Date("2026-01-02T00:00:00Z");
  for (const name of [TOOL, APP, LIB])
    db.addRepo(name, {
      status: "INDEXED", headCommit: "abcdef0123", metadata: { codeHostMetadata: { github: { language: "Go" } } }, pushedAt: at, lastIndexedAt: at, createdAt: at, indexRequestedAt: at,
      lastSyncOutcome: "unchanged", lastSyncAt: at, kbScannedCommit: "old", kbExcluded: name === LIB, kbRequest: "scan", external_codeHostType: name === TOOL ? "genericGitHost" : "github",
    });
  const service = () => new UiProductService(db.db, {} as never, () => 0, async () => knowledgeBaseSchema.parse({ enabled: true }));
  const read = async () => [await service().get("cols"), await service().status("cols")];
  const repo = db.db.repo as any;
  const findMany = repo.findMany;
  let select: Record<string, boolean> | undefined;
  repo.findMany = async (args: any) => ((select = args.select), findMany(args));
  const selected = await read();
  repo.findMany = async (args: any) => findMany({ where: args.where });
  assert.deepEqual(selected, await read());
  assert.ok(select && !select.error, "columns are selected, unused ones left out");
});
