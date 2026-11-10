import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scopeFor } from "@falkon/shared";
import { fakeUsageStore } from "../../../../../packages/shared/src/usage.fake";
import { toolDeps } from "../tools";
import { createMessageStream } from "./agent";
import { breaker } from "./breaker";
import { fakeOpenAi, type Turn } from "./fakeOpenAi";
import { meter } from "./usage";

// S105 (D231): each run's finished steps are added to the Product's row, whatever ended the run; per-call caps stop MCP runs.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ask-usage-"));
const REPO = "fixtures.test/atlas";
const DAY = "2026-11-10";
const user = { id: "u1", role: "user" as const, parts: [{ type: "text" as const, text: "What does it do?" }] };
before(() => {
  fs.writeFileSync(path.join(dir, "a.txt"), "hello\n");
  mock.method(toolDeps, "getRepo", async (name: string) => (name === REPO ? { name, displayName: null, codeHostType: "genericGitHost", webUrl: null, defaultBranch: "main", isFork: false, isArchived: false, pushedAt: null, indexedAt: null, indexedRevisions: [], path: dir } : undefined));
});
after(() => { mock.restoreAll(); fs.rmSync(dir, { recursive: true, force: true }); });

const read = { tool: "read_file", args: { repo: REPO, path: "a.txt", ref: "WORKTREE" } };
const ZERO = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, calls: 0 };

/** One turn over the scripted fake model. `read` returns the chunks seen; `stops` the reasons the run was stopped for. */
async function run(turns: Turn[], o: { product?: string; limits?: { callTokens: number; callSeconds: number }; cancelAfter?: string } = {}) {
  const fake = await fakeOpenAi(turns);
  const store = fakeUsageStore();
  meter.store = store;
  meter.now = () => new Date(`${DAY}T12:00:00Z`);
  const stops: string[] = [];
  const warn = mock.method(console, "warn", () => {});
  const log = mock.method(console, "log", () => {});
  try {
    const stream = await createMessageStream({
      audience: "agent", messages: [user], selectedRepos: [REPO], scope: scopeFor(["*"]), model: { provider: "openai-compatible", model: "m", baseUrl: fake.url },
      permit: breaker.admit({ provider: "openai-compatible", model: "m" }), product: o.product,
      limits: o.limits && { ...o.limits, onStop: (why) => void stops.push(why) },
    });
    const chunks: { type: string }[] = [];
    const r = stream.getReader();
    for (let c = await r.read(); !c.done; c = await r.read()) {
      chunks.push(c.value);
      if (o.cancelAfter && c.value.type === o.cancelAfter) { await r.cancel(); break; }
    }
    // The run's own cleanup (recording) may still be finishing after a cancel.
    for (let i = 0; i < 100 && o.cancelAfter && (await store.get("alpha", DAY)).calls === 0; i++) await new Promise((res) => setTimeout(res, 20));
    return { store, stops, requests: fake.requests.length, warnings: warn.mock.calls.map((c) => String(c.arguments[0])), chunks };
  } finally { warn.mock.restore(); log.mock.restore(); fake.close(); }
}

test("a finished run adds its steps' input, output and cached input tokens and one call to the Product's row for today", async () => {
  const { store } = await run([{ ...read, usage: { in: 100, cached: 40, out: 5 } }, { text: "<!--answer-->\nok", usage: { in: 150, cached: 90, out: 6 } }], { product: "alpha" });
  assert.deepEqual(await store.get("alpha", DAY), { inputTokens: 250, outputTokens: 11, cachedInputTokens: 130, calls: 1 });
  assert.deepEqual(await store.get("beta", DAY), ZERO);
});

test("a run with no Product (the web Ask routes) records nothing", async () => {
  const { store } = await run([{ text: "<!--answer-->\nok" }]);
  assert.equal(store.gets, 0);
  assert.deepEqual(await store.get("alpha", DAY), ZERO);
});

test("a provider that reports no usage counts as zero, with exactly one log line for the run", async () => {
  const { store, warnings } = await run([{ ...read, usage: null }, { text: "<!--answer-->\nok", usage: null }], { product: "alpha" });
  assert.deepEqual(await store.get("alpha", DAY), { ...ZERO, calls: 1 });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /provider reported no usage for 2 of 2 model call\(s\); counted as zero/);
});

test("the token cap stops a run between steps and records what it spent; the model is not asked again", async () => {
  const { store, stops, requests } = await run([{ ...read, usage: { in: 90, out: 20 } }, { ...read, usage: { in: 5, out: 5 } }, { text: "<!--answer-->\nok" }], { product: "alpha", limits: { callTokens: 100, callSeconds: 60 } });
  assert.deepEqual(stops, ["tokens"]);
  assert.equal(requests, 1);
  assert.deepEqual(await store.get("alpha", DAY), { inputTokens: 90, outputTokens: 20, cachedInputTokens: 0, calls: 1 });
});

test("a cap of exactly the tokens spent stops the run; one token more lets it go on", async () => {
  const turns: Turn[] = [{ ...read, usage: { in: 60, out: 40 } }, { text: "<!--answer-->\nok", usage: { in: 1, out: 1 } }];
  const exact = await run(turns, { product: "alpha", limits: { callTokens: 100, callSeconds: 60 } });
  assert.deepEqual([exact.stops, exact.requests], [["tokens"], 1]);
  const over = await run(turns, { product: "alpha", limits: { callTokens: 101, callSeconds: 60 } });
  assert.deepEqual([over.stops, over.requests], [[], 2]);
});

test("a run that finishes its answer over the cap is not stopped", async () => {
  const { stops, store } = await run([{ text: "<!--answer-->\nok", usage: { in: 500, out: 500 } }], { product: "alpha", limits: { callTokens: 10, callSeconds: 60 } });
  assert.deepEqual(stops, []);
  assert.equal((await store.get("alpha", DAY)).inputTokens, 500);
});

test("the time cap aborts a run stuck in a model call, still records the steps that finished, and the stream ends", async () => {
  const { store, stops, chunks } = await run([{ ...read, usage: { in: 10, out: 1 } }, { hang: "thinking" }], { product: "alpha", limits: { callTokens: 100_000, callSeconds: 0.3 } });
  assert.deepEqual(stops, ["seconds"]);
  assert.equal(chunks.at(-1)!.type, "finish");
  assert.deepEqual(await store.get("alpha", DAY), { inputTokens: 10, outputTokens: 1, cachedInputTokens: 0, calls: 1 });
});

test("a client that cancels the stream mid-run still has its finished steps recorded", async () => {
  const { store } = await run([{ ...read, usage: { in: 10, out: 1 } }, { hang: "thinking" }], { product: "alpha", cancelAfter: "finish-step" });
  assert.deepEqual(await store.get("alpha", DAY), { inputTokens: 10, outputTokens: 1, cachedInputTokens: 0, calls: 1 });
});
