// R1 to R5 through the real agent: a scripted OpenAI-compatible model, the process-wide breaker, a mocked monotonic clock.
import { test, after, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { scopeFor } from "@falkon/shared";
import { configureChatMetrics, modelBreakerExposition } from "../../telemetry/chat";
import { metrics } from "../../telemetry/runtime";
import { createMessageStream } from "./agent";
import { breaker, MAX_CONCURRENT, OPEN_MS } from "./breaker";
import { chatName, MAX_NAMING } from "./chat";
import { fakeOpenAi } from "./fakeOpenAi";
import { AskError } from "./errors";

const user = { id: "u1", role: "user" as const, parts: [{ type: "text" as const, text: "What does it do?" }] };
let url = "";
const model = () => ({ provider: "openai-compatible", model: "m", baseUrl: url });
// The SDK leaves its idle timer pending after an aborted run; a short default keeps the test process from lingering 60 s.
const IDLE_DEFAULT = "2000";
process.env.FALKON_MODEL_IDLE_MS = IDLE_DEFAULT;
const fake = await fakeOpenAi();
url = fake.url;

let clock = 1_000;
beforeEach(() => {
  breaker.reset();
  clock = 1_000;
  mock.method(performance, "now", () => clock);
});
afterEach(() => mock.restoreAll());
after(() => fake.close());

/** Admits (as the callers do, before storing anything) and runs a turn; a refusal throws. */
const turn = async (o: { abortSignal?: AbortSignal; postProcess?: () => Promise<never[]>; messages?: typeof user[] } = {}) =>
  createMessageStream({ audience: "human", messages: [user], selectedRepos: [], scope: scopeFor(["*"]), model: model(), permit: breaker.admit(model()), ...o });
async function drainAll(stream: ReadableStream) {
  const r = stream.getReader();
  try { while (!(await r.read()).done); } catch { /* an errored stream still ends the turn */ }
}
const run = async (o?: Parameters<typeof turn>[0]) => drainAll(await turn(o));
/** The refusal a new turn gets, or undefined when it was admitted (it is then run to its end). */
const refused = async () => turn().then((s) => drainAll(s), (e: unknown) => e as AskError) as Promise<AskError | undefined>;
/** True when every slot of the model is free (eight can be taken at once). */
function slotsFree() {
  const held: { release(): void }[] = [];
  try { for (let i = 0; i < MAX_CONCURRENT; i++) held.push(breaker.admit(model())); return true; } catch { return false; } finally { held.forEach((h) => h.release()); }
}
const until = async (cond: () => boolean) => { for (let i = 0; i < 150 && !cond(); i++) await new Promise((r) => setTimeout(r, 20)); assert(cond(), "condition not met in time"); };

test("5 failing turns open the breaker: the sixth is refused 503 MODEL_UNAVAILABLE with retry-after and the model is not called", async (t) => {
  configureChatMetrics([model()], breaker.allowsNaming);
  const closedMetrics = modelBreakerExposition();
  fake.play([{ status: 503 }]);
  for (let i = 0; i < 5; i++) await run();
  const openMetrics = modelBreakerExposition();
  const errorMetrics = await metrics.metrics();
  const asked = fake.requests.length;
  const e = await refused();
  assert.deepEqual([e?.statusCode, e?.errorCode, e?.retryAfter], [503, "MODEL_UNAVAILABLE", Math.ceil(e!.retryAfter!)]);
  assert.ok(e!.retryAfter! >= 24 && e!.retryAfter! <= 36);
  assert.equal(fake.requests.length, asked, "a refused turn makes no model call");
  await t.test("the breaker gauge reports closed and open", () => {
    assert.match(closedMetrics, /falkon_breaker_open\{model="openai-compatible\/m"\} 0/);
    assert.match(openMetrics, /falkon_breaker_open\{model="openai-compatible\/m"\} 1/);
  });
  await t.test("provider errors appear in the LLM error counter", () => {
    assert.match(errorMetrics, /falkon_llm_errors_total\{model="openai-compatible\/m",outcome="provider_error"\} 5/);
  });
});

test("a 503 from the provider (after the SDK's own retries) counts; a 401 never does", async () => {
  fake.play([{ status: 401 }]);
  for (let i = 0; i < 8; i++) await run();
  assert.equal(await refused(), undefined, "bad key: still closed");
  assert.equal(slotsFree(), true, "and no slot leaked");
  fake.play([{ status: 503 }]);
  for (let i = 0; i < 5; i++) await run();
  assert.equal((await refused())?.errorCode, "MODEL_UNAVAILABLE");
});

test("an error event in the stream is not classified: five such turns neither open the breaker nor leak a slot", async () => {
  fake.play([{ fail: "partial" }]);
  for (let i = 0; i < 6; i++) await run();
  assert.equal(await refused(), undefined);
  assert.equal(slotsFree(), true);
});

test("a recovering model: after the open time one probe goes through, a concurrent caller is refused, success closes", async () => {
  fake.play([{ status: 503 }]);
  for (let i = 0; i < 5; i++) await run();
  clock += OPEN_MS * 1.2 + 1;
  const hold = Promise.withResolvers<string>();
  fake.play([{ hang: "<!--answer-->\nok", rest: hold.promise }]);
  const probe = await turn();
  assert.equal((await refused())?.retryAfter, 5, "second half-open caller");
  hold.resolve("");
  await drainAll(probe);
  fake.play([{ text: "<!--answer-->\nfine" }]);
  await run();
  await run();
  assert.equal(await refused(), undefined, "closed");
});

test("a probe that fails reopens for a fresh open time", async () => {
  fake.play([{ status: 503 }]);
  for (let i = 0; i < 5; i++) await run();
  clock += OPEN_MS * 1.2 + 1;
  await run();
  const e = await refused();
  assert.ok(e!.retryAfter! >= 24);
});

test("a probe that never finishes does not wedge the breaker: Stop frees the permit and the next caller probes", async () => {
  fake.play([{ status: 503 }]);
  for (let i = 0; i < 5; i++) await run();
  clock += OPEN_MS * 1.2 + 1;
  fake.play([{ hang: "never" }]);
  const stop = new AbortController();
  const probe = turn({ abortSignal: stop.signal }).then(drainAll);
  assert.equal((await refused())?.retryAfter, 5);
  stop.abort();
  await probe;
  fake.play([{ text: "<!--answer-->\nback" }]);
  await run();
  assert.equal(await refused(), undefined, "the abort counted as neither; the next probe succeeded and closed it");
});

test("slots are released on finish, model failure, a thrown postProcess, a failure before the stream, abort and a cancelled stream", async () => {
  fake.play([{ text: "<!--answer-->\nhi" }]);
  for (let i = 0; i < 4; i++) await run();
  assert.equal(slotsFree(), true, "finish");

  fake.play([{ status: 503 }]);
  for (let i = 0; i < 4; i++) await run();
  assert.equal(slotsFree(), true, "model failure");

  fake.play([{ fail: "x" }]);
  for (let i = 0; i < 4; i++) await run();
  assert.equal(slotsFree(), true, "unclassified error");

  breaker.reset();
  fake.play([{ text: "<!--answer-->\nhi" }]);
  for (let i = 0; i < 4; i++) await run({ postProcess: async () => { throw new Error("boom"); } });
  assert.equal(slotsFree(), true, "thrown postProcess");

  for (let i = 0; i < 4; i++) await createMessageStream({ audience: "human", messages: [user], selectedRepos: [], scope: scopeFor(["*"]), model: { ...model(), baseUrl: undefined }, permit: breaker.admit(model()) }).catch(() => undefined);
  assert.equal(slotsFree(), true, "model cannot be built");

  fake.play([{ hang: "slow" }]);
  for (let i = 0; i < 4; i++) {
    const stop = new AbortController();
    const done = turn({ abortSignal: stop.signal }).then(drainAll);
    await until(() => fake.requests.length > i);
    stop.abort();
    await done;
  }
  await until(slotsFree);

  fake.play([{ hang: "slow" }]);
  for (let i = 0; i < 4; i++) {
    const r = (await turn()).getReader();
    await r.read();
    await r.cancel();
  }
  await until(slotsFree);
});

test("a ninth concurrent turn is refused with retry-after 5 and a stopped turn frees its slot", async () => {
  fake.play([{ hang: "slow" }]);
  const stops = Array.from({ length: MAX_CONCURRENT }, () => new AbortController());
  const turns = await Promise.all(stops.map((s) => turn({ abortSignal: s.signal })));
  const e = await refused();
  assert.deepEqual([e?.errorCode, e?.retryAfter], ["MODEL_UNAVAILABLE", 5]);
  stops.forEach((s) => s.abort());
  await Promise.all(turns.map(drainAll));
  await until(slotsFree);
});

test("naming is skipped while the breaker is open (no model call, no error), and still runs at the cap, taking no slot", async () => {
  const before = fake.nameRequests;
  assert.equal(await chatName("q", model()), "A title");
  assert.equal(fake.nameRequests, before + 1);
  fake.play([{ status: 503 }]);
  for (let i = 0; i < 5; i++) await run();
  assert.equal(await chatName("q", model()), undefined);
  assert.equal(fake.nameRequests, before + 1);
  breaker.reset();
  const held = Array.from({ length: MAX_CONCURRENT }, () => breaker.admit(model()));
  assert.equal(await chatName("q", model()), "A title", "the eighth turn's own slot does not stop it naming");
  held.forEach((h) => h.release());
  assert.equal(slotsFree(), true, "naming held no slot");
});

test("naming failures count against the model; a client error does not", async () => {
  fake.setTitle(null);
  for (let i = 0; i < 6; i++) await chatName("q", model()).catch(() => undefined);
  assert.equal(await refused(), undefined, "400s do not count");
  fake.setTitle("A title");
});

test("a provider that stalls mid-answer ends the turn as a visible error that counts as a failure", async () => {
  process.env.FALKON_MODEL_IDLE_MS = "150";
  try {
    fake.play([{ hang: "<!--answer-->\nhalf" }]);
    const r = (await turn()).getReader();
    const chunks: { type: string; errorText?: string }[] = [];
    try { for (let c = await r.read(); !c.done; c = await r.read()) chunks.push(c.value as never); } catch { /* ends */ }
    assert.equal(chunks.find((c) => c.type === "error")?.errorText, "The model stopped responding. Try again.");
    for (let i = 0; i < 4; i++) await run();
    assert.equal((await refused())?.errorCode, "MODEL_UNAVAILABLE", "five stalls open the breaker");
  } finally { process.env.FALKON_MODEL_IDLE_MS = IDLE_DEFAULT; }
});

test("a turn that runs past the total deadline ends as the same visible error and counts as a failure", async () => {
  process.env.FALKON_MODEL_TOTAL_MS = "150";
  try {
    fake.play([{ hang: "<!--answer-->\nslow" }]);
    for (let i = 0; i < 5; i++) await run();
    assert.equal((await refused())?.errorCode, "MODEL_UNAVAILABLE");
  } finally { delete process.env.FALKON_MODEL_TOTAL_MS; }
});

test("a stall on one model opens only that model's breaker", async () => {
  process.env.FALKON_MODEL_IDLE_MS = "100";
  try {
    fake.play([{ hang: "<!--answer-->\nhalf" }]);
    for (let i = 0; i < 5; i++) await run();
    assert.equal((await refused())?.errorCode, "MODEL_UNAVAILABLE");
    assert.doesNotThrow(() => breaker.admit({ provider: "openai-compatible", model: "other" }).release());
  } finally { process.env.FALKON_MODEL_IDLE_MS = IDLE_DEFAULT; }
});

test("naming: a stalled title call is cut at its deadline and counts as the model's failure", async () => {
  process.env.FALKON_NAME_TIMEOUT_MS = "100";
  const hold = Promise.withResolvers<void>();
  fake.holdTitle(hold.promise);
  try {
    for (let i = 0; i < 5; i++) await assert.rejects(chatName("q", model()));
    assert.equal((await refused())?.errorCode, "MODEL_UNAVAILABLE", "five stalled titles open the breaker");
  } finally { fake.holdTitle(null); hold.resolve(); delete process.env.FALKON_NAME_TIMEOUT_MS; }
});

test("naming takes its own permit: at MAX_NAMING in flight the next skips (no call), answers keep every slot, a finished title frees its permit", async () => {
  const hold = Promise.withResolvers<void>();
  fake.holdTitle(hold.promise);
  const before = fake.nameRequests;
  const stop = new AbortController();
  const inflight = Array.from({ length: MAX_NAMING }, () => chatName("q", model(), undefined, stop.signal));
  await until(() => fake.nameRequests === before + MAX_NAMING);
  assert.equal(slotsFree(), true, "naming held no answer slot");
  assert.equal(await chatName("q", model()), undefined, "saturated: skipped");
  assert.equal(fake.nameRequests, before + MAX_NAMING);
  hold.resolve();
  assert.deepEqual(await Promise.all(inflight), Array(MAX_NAMING).fill("A title"));
  fake.holdTitle(null);
  assert.equal(await chatName("q", model()), "A title", "permits released");
});

test("naming is cancelled with the turn: Stop aborts the title call, no error, no failure counted, permit freed", async () => {
  const hold = Promise.withResolvers<void>();
  fake.holdTitle(hold.promise);
  const stop = new AbortController();
  const before = fake.nameRequests;
  const named = chatName("q", model(), undefined, stop.signal);
  await until(() => fake.nameRequests === before + 1);
  stop.abort();
  assert.equal(await named, undefined);
  hold.resolve();
  fake.holdTitle(null);
  fake.play([{ text: "<!--answer-->\nok" }]);
  for (let i = 0; i < 6; i++) await chatName("q", model(), undefined, AbortSignal.abort());
  assert.equal(await refused(), undefined, "aborts never open the breaker");
  assert.equal(await chatName("q", model()), "A title");
});
