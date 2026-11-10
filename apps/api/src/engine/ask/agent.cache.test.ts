import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { UIMessage } from "ai";
import { scopeFor } from "@falkon/shared";
import { fakeUsageStore } from "../../../../../packages/shared/src/usage.fake";
import { toolDeps } from "../tools";
import { createMessageStream } from "./agent";
import { breaker } from "./breaker";
import { fakeAnthropic, type AnthropicTurn } from "./fakeAnthropic";
import { fakeOpenAi, type Turn } from "./fakeOpenAi";
import { meter } from "./usage";

// S106 (D232): Anthropic requests carry cache markers on the system prompt and the newest message of every step; OpenAI-style bodies carry none.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ask-cache-"));
const REPO = "fixtures.test/atlas";
const DAY = "2026-11-10";
const user = (text: string): UIMessage => ({ id: `u-${text}`, role: "user" as const, parts: [{ type: "text" as const, text }] });
before(() => {
  process.env.ANTHROPIC_API_KEY = "test";
  fs.writeFileSync(path.join(dir, "a.txt"), "hello\n");
  for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(dir, `file-with-a-long-name-${i}.txt`), "");
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
  git("init", "-q"); git("add", "."); git("commit", "-qm", "x");
  mock.method(toolDeps, "getRepo", async (name: string) => (name === REPO ? { name, displayName: null, codeHostType: "genericGitHost", webUrl: null, defaultBranch: "main", isFork: false, isArchived: false, pushedAt: null, indexedAt: null, indexedRevisions: [], path: dir } : undefined));
});
after(() => { mock.restoreAll(); fs.rmSync(dir, { recursive: true, force: true }); });

const read = { tool: "read_file", args: { repo: REPO, path: "a.txt", ref: "WORKTREE" } };
const MARK = { type: "ephemeral" };
const marks = (body: unknown) => JSON.stringify(body).match(/"cache_control"/g)?.length ?? 0;

async function drain(model: { provider: string; model: string; baseUrl: string }, messages: UIMessage[] = [user("What does it do?")]) {
  const store = fakeUsageStore();
  meter.store = store;
  meter.now = () => new Date(`${DAY}T12:00:00Z`);
  const log = mock.method(console, "log", () => {});
  try {
    const stream = await createMessageStream({ audience: "agent", messages, selectedRepos: [REPO], scope: scopeFor(["*"]), model, permit: breaker.admit(model), product: "alpha" });
    const r = stream.getReader();
    for (let c = await r.read(); !c.done; c = await r.read());
    return store;
  } finally { log.mock.restore(); }
}

const lastBlock = (m: { content: unknown }) => (Array.isArray(m.content) ? m.content.at(-1) : m.content) as { cache_control?: unknown };

test("anthropic: step one marks the system prompt and the one message, and nothing else", async () => {
  const fake = await fakeAnthropic([{ text: "<!--answer-->\nok" }]);
  await drain({ provider: "anthropic", model: "m", baseUrl: fake.url });
  fake.close();
  const body = fake.requests[0]!;
  assert.equal(body.messages.length, 1);
  assert.deepEqual(body.system!.at(0)!.cache_control, MARK);
  assert.deepEqual(lastBlock(body.messages[0]!).cache_control, MARK);
  assert.equal(marks(body), 2, "one marker on the system prompt, one on the single message");
});

test("anthropic: a later step marks the newest message (the tool result) and the older marker is gone", async () => {
  const fake = await fakeAnthropic([read, { text: "<!--answer-->\nok" }]);
  await drain({ provider: "anthropic", model: "m", baseUrl: fake.url });
  fake.close();
  const [one, two] = fake.requests as [typeof fake.requests[0], typeof fake.requests[0]];
  assert.ok(two.messages.length > one.messages.length);
  assert.deepEqual(lastBlock(two.messages.at(-1)!).cache_control, MARK);
  assert.deepEqual(two.system![0]!.cache_control, MARK);
  assert.equal(marks(two), 2);
});

test("a conversation of several messages marks only the newest one", async () => {
  const fake = await fakeAnthropic([{ text: "<!--answer-->\nok" }]);
  const earlier: UIMessage = { id: "a", role: "assistant", parts: [{ type: "text" as const, text: "<!--answer-->\nearlier" }] };
  await drain({ provider: "anthropic", model: "m", baseUrl: fake.url }, [user("first"), earlier, user("second")]);
  fake.close();
  const body = fake.requests[0]!;
  assert.equal(body.messages.length, 3);
  assert.equal(marks(body), 2);
  assert.deepEqual(lastBlock(body.messages.at(-1)!).cache_control, MARK);
});

test("cached input tokens of an anthropic reply land in the Product's usage row", async () => {
  const turns: AnthropicTurn[] = [{ ...read, usage: { in: 100, cached: 40, out: 5 } }, { text: "<!--answer-->\nok", usage: { in: 50, cached: 90, out: 6 } }];
  const fake = await fakeAnthropic(turns);
  const store = await drain({ provider: "anthropic", model: "m", baseUrl: fake.url });
  fake.close();
  assert.equal((await store.get("alpha", DAY)).cachedInputTokens, 130);
});

test("openai-compatible bodies carry no cache marker and no provider options", async () => {
  const turns: Turn[] = [{ ...read }, { text: "<!--answer-->\nok" }];
  const fake = await fakeOpenAi(turns);
  await drain({ provider: "openai-compatible", model: "m", baseUrl: fake.url });
  fake.close();
  assert.equal(fake.requests.length, 2);
  assert.equal(marks(fake.requests), 0);
  assert.doesNotMatch(JSON.stringify(fake.requests), /cache|anthropic|providerOptions/i);
  for (const m of fake.requests[0]!.messages) assert.deepEqual(Object.keys(m).sort(), ["content", "role"]);
});

test("search-heavy run: markers sit on the system prompt, the last message whose stub form is final, and the newest; at most 4, and the stable prefix never changes", async () => {
  const tree = { tool: "list_tree", args: { repo: REPO } }; // stubbed once older than three steps
  const fake = await fakeAnthropic([tree, tree, tree, tree, tree, tree, tree, { text: "<!--answer-->\nok" }]);
  await drain({ provider: "anthropic", model: "m", baseUrl: fake.url });
  fake.close();
  assert.equal(fake.requests.length, 8);
  const strip = (v: unknown) => JSON.stringify(v, (k, x) => (k === "cache_control" ? undefined : x));
  fake.requests.forEach((body, n) => {
    // Request n follows n tool steps: tool message k is body message 2 + 2k; the stable one is k = n - 4.
    const marked = body.messages.flatMap((m, i) => (lastBlock(m).cache_control ? [i] : []));
    assert.deepEqual(marked, [...(n >= 4 ? [2 + 2 * (n - 4)] : []), 2 * n], `request ${n}`);
    assert.deepEqual(body.system![0]!.cache_control, MARK);
    assert.ok(marks(body) <= 4);
    const next = fake.requests[n + 1];
    if (next && n >= 4) assert.equal(strip(body.messages.slice(0, 3 + 2 * (n - 4))), strip(next.messages.slice(0, 3 + 2 * (n - 4))), `stable prefix of request ${n} is unchanged in request ${n + 1}`);
  });
});
