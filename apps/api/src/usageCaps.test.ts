// S105 (D231): the daily cap before any model call (MCP ask_codebase and UI chat), per-call caps with a stop note, usage recorded
// including the chat-naming call, one config load per ask. Real agent over a scripted OpenAI-compatible model and the in-memory engine database.
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { createAdminApp } from "./admin";
import { ConnectionService } from "./connections";
import { fakeEngineDb } from "./fakeEngineDb";
import { ThreadService } from "./threads";
import { UiProductService } from "./ui";
import { seedContractRepo } from "../../../tests/contract/fixture";
import { fakeUsageStore } from "../../../packages/shared/src/usage.fake";
import { fakeOpenAi } from "./engine/ask/fakeOpenAi";
import { AskError } from "./engine/ask/errors";
import { meter } from "./engine/ask/usage";

const fixture = seedContractRepo();
process.env.DATA_DIR = fixture.dir;
process.env.CONFIG_PATH = path.join(fixture.dir, "config.json");
process.env.FALKON_SECRET_KEY = Buffer.alloc(32, 3).toString("base64");
const TOKEN = "t".repeat(40);
const IN = "fixtures.test/atlas";
const DAY = "2026-11-10";
const ANSWER = "<!--answer-->\nGreeting is here.";
const config = (agentTools: object) => fs.writeFileSync(process.env.CONFIG_PATH!, JSON.stringify({ agentTools: { enabled: true, ...agentTools } }));
const at = (iso: string) => (meter.now = () => new Date(iso));

const engine = fakeEngineDb();
const fake = await fakeOpenAi();
let admin: INestApplication;
let base: string;
let askCodebase: typeof import("./engine/ask/chat").askCodebase;
let scope: ReturnType<typeof import("@falkon/shared").scopeFor>;
before(async () => {
  process.env.LLM_BASE_URL = fake.url;
  process.env.LLM_MODEL = "fixture-model";
  process.env.LLM_API_KEY = "k";
  const { toolDeps, productDeps } = await import("./engine/tools");
  const shared = await import("@falkon/shared");
  const row = { name: IN, displayName: null, codeHostType: "genericGitHost", webUrl: null, defaultBranch: "refs/heads/main", isFork: false, isArchived: false, pushedAt: null, indexedAt: null, indexedRevisions: ["HEAD"], path: fixture.bare };
  mock.method(toolDeps, "getRepo", async (name: string) => (name === IN ? row : undefined));
  mock.method(toolDeps, "listRepos", async () => [row]);
  shared.setRepoResolver(async (name) => (name === IN ? fixture.bare : undefined));
  engine.addRepo(IN, { status: "INDEXED", headCommit: "abcdef0123456", lastIndexedAt: new Date(), pushedAt: new Date(Date.now() - 60_000) });
  await engine.product.create({ data: { slug: "alpha", name: "alpha", definition: { include: [IN] }, repoNames: [IN] } });
  const { prisma } = await import("@falkon/db");
  for (const model of ["chat", "product", "repo", "connection", "knowledgeScan"] as const) Object.defineProperty(prisma, model, { value: (engine.db as never)[model], configurable: true });
  ({ askCodebase } = await import("./engine/ask/chat"));
  const connections = new ConnectionService(engine.db as never);
  const ui = new UiProductService(engine.db, connections);
  productDeps.generation = async (slug) => (await ui.status(slug)).generation ?? "";
  scope = { ...shared.scopeFor([IN]), principal: "key:x" };
  admin = await createAdminApp(TOKEN, {}, connections, ui, new ThreadService(engine.db, ui));
  await admin.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(admin.getHttpServer().address() as AddressInfo).port}`;
});
after(async () => {
  await admin.close();
  fake.close();
  mock.restoreAll();
  const { prisma } = await import("@falkon/db");
  for (const model of ["chat", "product", "repo", "connection", "knowledgeScan"]) delete (prisma as never)[model];
  fs.rmSync(fixture.dir, { recursive: true, force: true });
});

/** A fresh store holding `used` tokens for alpha today, the clock at noon, the caps from the config file. */
async function fresh(used: number, agentTools: object = {}) {
  meter.store = fakeUsageStore();
  at(`${DAY}T12:00:00Z`);
  if (used) await meter.store.add("alpha", DAY, { inputTokens: used, outputTokens: 0, cachedInputTokens: 0, calls: 1 });
  config(agentTools);
  fake.play([{ text: ANSWER, usage: { in: 10, out: 5 } }]);
  engine.chats.length = 0;
}
const ask = () => askCodebase({ query: "Where is the greeting?", scope, product: "alpha" });
const refused = (e: unknown) => e instanceof AskError && e.statusCode === 429 && e.errorCode === "DAILY_CAP_REACHED";

test("daily cap: a Product at or over it is refused before any model call, any chat row, naming included; the message names the UTC reset", async () => {
  for (const used of [1000, 1001, 50_000]) {
    await fresh(used, { dailyTokens: 1000 });
    const named = fake.nameRequests;
    await assert.rejects(ask(), (e) => refused(e) && /resets at 2026-11-11 00:00 UTC/.test((e as AskError).message) && (e as AskError).retryAfter === 12 * 3600);
    assert.deepEqual([fake.requests.length, fake.nameRequests - named, engine.chats.length], [0, 0, 0]);
  }
});

test("daily cap: one token under it still runs", async () => {
  await fresh(999, { dailyTokens: 1000 });
  assert.match((await ask()).answer, /Greeting is here/);
});

test("daily cap: 23:59:59 UTC is refused, 00:00:00 UTC the next day starts a fresh row and runs", async () => {
  await fresh(1000, { dailyTokens: 1000 });
  at(`${DAY}T23:59:59Z`);
  await assert.rejects(ask(), (e) => refused(e) && /resets at 2026-11-11 00:00 UTC/.test((e as AskError).message) && (e as AskError).retryAfter === 1);
  at("2026-11-11T00:00:00Z");
  assert.match((await ask()).answer, /Greeting is here/);
  assert.equal((await meter.store.get("alpha", "2026-11-11")).calls, 2, "the run and its name, on the new day");
  assert.equal((await meter.store.get("alpha", DAY)).inputTokens, 1000, "yesterday's row is untouched");
});

test("usage: a run and its chat name both land in the day's row (two calls)", async () => {
  await fresh(0);
  await ask();
  assert.deepEqual(await meter.store.get("alpha", DAY), { inputTokens: 10 + 1, outputTokens: 5 + 1, cachedInputTokens: 0, calls: 2 });
});

test("daily cap: two concurrent runs crossing it together both finish, lose no increment, and the next is refused", async () => {
  await fresh(0, { dailyTokens: 100 });
  fake.play([{ text: ANSWER, usage: { in: 60, out: 0 } }]);
  const both = await Promise.all([ask(), ask()]);
  assert.ok(both.every((r) => /Greeting is here/.test(r.answer)));
  assert.deepEqual(await meter.store.get("alpha", DAY), { inputTokens: 2 * (60 + 1), outputTokens: 2 * 1, cachedInputTokens: 0, calls: 4 });
  await assert.rejects(ask(), refused);
});

test("per-call cap: a run over callTokens stops with what it has, a plain stop note, and still records its usage", async () => {
  await fresh(0, { callTokens: 100 });
  fake.play([{ tool: "read_file", args: { repo: IN, path: "src/hello.ts" }, usage: { in: 90, out: 20 } }, { text: ANSWER }]);
  const r = await ask();
  assert.equal(r.stopNote, "Stopped early: this call reached its limit of 100 tokens. The answer above is only what the agent had by then.");
  assert.equal(fake.requests.length, 1);
  assert.deepEqual(await meter.store.get("alpha", DAY), { inputTokens: 90 + 1, outputTokens: 20 + 1, cachedInputTokens: 0, calls: 2 });
});

test("a run within its caps has no stop note", async () => {
  await fresh(0);
  assert.equal((await ask()).stopNote, undefined);
});

test("one config load per ask, with the caps read from it", async () => {
  await fresh(0, { dailyTokens: 500, callTokens: 5000 });
  const read = mock.method(fsp, "readFile");
  try {
    await ask();
    assert.equal(read.mock.calls.filter((c) => c.arguments[0] === process.env.CONFIG_PATH).length, 1);
  } finally { read.mock.restore(); }
});

// ---- UI chat ----
const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
async function chat(text: string) {
  const created = await fetch(`${base}/ui/products/alpha/threads`, { method: "POST", headers, body: "{}" });
  const id = ((await created.json()) as { id: string }).id;
  const res = await fetch(`${base}/ui/products/alpha/threads/${id}/messages`, { method: "POST", headers, body: JSON.stringify({ text }) });
  return { id, res, raw: await res.text() };
}

test("UI chat: over the daily cap answers 429 with the reset time and retry-after, stores no question and makes no model call", async () => {
  await fresh(1000, { dailyTokens: 1000 });
  const named = fake.nameRequests;
  const { id, res, raw } = await chat("Where is the greeting?");
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("retry-after"), String(12 * 3600));
  const body = JSON.parse(raw);
  assert.equal(body.errorCode, "DAILY_CAP_REACHED");
  assert.match(body.message, /resets at 2026-11-11 00:00 UTC/);
  assert.deepEqual([fake.requests.length, fake.nameRequests - named, (engine.chats.find((c) => c.id === id)!.messages as unknown[]).length], [0, 0, 0]);
});

test("UI chat: a turn under the cap runs and its usage and chat name are recorded; no per-call cap applies", async () => {
  await fresh(0, { dailyTokens: 1000, callTokens: 1 });
  fake.play([{ text: ANSWER, usage: { in: 500, out: 5 } }]);
  const { res, raw } = await chat("Where is the greeting?");
  assert.equal(res.status, 200);
  assert.match(raw, /Greeting is here/);
  // The stream ends before the run's cleanup has recorded: wait for it.
  for (let i = 0; i < 100 && (await meter.store.get("alpha", DAY)).calls < 2; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(await meter.store.get("alpha", DAY), { inputTokens: 501, outputTokens: 6, cachedInputTokens: 0, calls: 2 });
});

// ---- Product status ----
test("status: a Product with no row yet shows zero against the cap; a row is read with one query; the cap config is cached for 30 s; the UTC day follows the clock", async () => {
  const store = fakeUsageStore();
  let clock = Date.parse(`${DAY}T23:59:59Z`);
  let loads = 0;
  const svc = new UiProductService(engine.db, new ConnectionService(engine.db as never), () => clock, undefined, undefined, store, async () => (loads++, 777));
  const zero = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, calls: 0 };

  assert.deepEqual((await svc.status("alpha")).usage, { day: DAY, ...zero, dailyTokens: 777 });
  assert.equal(store.gets, 1, "one row read per status");

  await store.add("alpha", DAY, { inputTokens: 5, outputTokens: 6, cachedInputTokens: 2, calls: 3 });
  await store.add("beta", DAY, { inputTokens: 999, outputTokens: 0, cachedInputTokens: 0, calls: 9 });
  assert.deepEqual((await svc.status("alpha")).usage, { day: DAY, inputTokens: 5, outputTokens: 6, cachedInputTokens: 2, calls: 3, dailyTokens: 777 });
  assert.equal(store.gets, 2);
  assert.equal(loads, 1, "the cap is not reloaded within the TTL");

  clock = Date.parse("2026-11-11T00:00:00Z");
  assert.deepEqual((await svc.status("alpha")).usage, { day: "2026-11-11", ...zero, dailyTokens: 777 });
  clock += 30_000;
  await svc.status("alpha");
  assert.equal(loads, 2, "reloaded after the TTL");
});

test("status: without a usage store (or with a config that will not load) it still answers; the cap falls back to the default", async () => {
  const bare = new UiProductService(engine.db, new ConnectionService(engine.db as never));
  assert.equal((await bare.status("alpha")).usage, undefined);
  const broken = new UiProductService(engine.db, new ConnectionService(engine.db as never), Date.now, undefined, undefined, fakeUsageStore(), async () => { throw new Error("config down"); });
  assert.equal((await broken.status("alpha")).usage!.dailyTokens, 2_000_000);
});

test("knowledge base scans are not counted: nothing in the backend (where scans run, under their own tokenBudget) reaches the usage store", () => {
  const dir = path.join(import.meta.dirname, "../../backend/src");
  const files = (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && !f.includes(".test."));
  assert.ok(files.some((f) => f.endsWith("kb/scan.ts")), "the scan source is where this test looks");
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), "utf8"), /UsageStore|ModelUsage|ask\/usage|recordUsage/, f);
});
