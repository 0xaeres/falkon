import { test } from "node:test";
import assert from "node:assert/strict";
import { createModelBreaker, ModelUnavailableError, MAX_CONCURRENT } from "./modelBreaker";
import { openAiClient, type LlmConfig } from "./kb/llm";

const cfg: LlmConfig = { baseUrl: "http://llm.test", apiKey: "k", model: "m" };
const ok = () => new Response(JSON.stringify({ choices: [{ message: { content: "x" }, finish_reason: "stop" }] }), { status: 200 });
const reqFor = (model: string) => ({ model, messages: [{ role: "user" as const, content: "hi" }] });

function setup(handler: (n: number, model: string) => Response | Promise<Response>) {
  let t = 1_000;
  const breaker = createModelBreaker(() => t, () => 0.5);
  const calls = { n: 0 };
  const real = globalThis.fetch;
  globalThis.fetch = (async (_u: string, init: RequestInit) => {
    calls.n++;
    return handler(calls.n, JSON.parse(String(init.body)).model);
  }) as typeof fetch;
  const client = openAiClient(cfg, { retries: 0, breaker, random: () => 0.5 });
  return { client, breaker, calls, tick: (ms: number) => void (t += ms), done: () => void (globalThis.fetch = real) };
}
async function trip(client: ReturnType<typeof openAiClient>, model = "m") {
  for (let i = 0; i < 5; i++) await assert.rejects(client.chat(reqFor(model)));
}

test("transient: five 503s open the breaker; the sixth call is refused with no fetch", async () => {
  const s = setup(() => new Response("down", { status: 503 }));
  try {
    await trip(s.client);
    const before = s.calls.n;
    await assert.rejects(s.client.chat(reqFor("m")), (e) => e instanceof ModelUnavailableError && e.retryAfter === 30);
    assert.equal(s.calls.n, before);
  } finally {
    s.done();
  }
});

test("permanent: 400s never open the breaker", async () => {
  const s = setup(() => new Response("bad", { status: 400 }));
  try {
    for (let i = 0; i < 8; i++) await assert.rejects(s.client.chat(reqFor("m")), /LLM 400/);
    assert.equal(s.calls.n, 8);
  } finally {
    s.done();
  }
});

test("timeout: five request timeouts open the breaker", async () => {
  const s = setup(() => Promise.reject(new DOMException("timed out", "TimeoutError")));
  try {
    await trip(s.client);
    await assert.rejects(s.client.chat(reqFor("m")), ModelUnavailableError);
  } finally {
    s.done();
  }
});

test("probe: after the window one call goes through, a second concurrent call is refused, success closes it", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const s = setup((n) => (n <= 5 ? new Response("down", { status: 503 }) : gate.then(ok)));
  try {
    await trip(s.client);
    s.tick(40_000);
    const probe = s.client.chat(reqFor("m"));
    await assert.rejects(s.client.chat(reqFor("m")), ModelUnavailableError);
    release();
    await probe;
    await s.client.chat(reqFor("m")); // closed again
    assert.equal(s.calls.n, 7);
  } finally {
    s.done();
  }
});

test("saturation: the ninth concurrent call is refused, and a slot frees when one settles", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const s = setup(() => gate.then(ok));
  try {
    const running = Array.from({ length: MAX_CONCURRENT }, () => s.client.chat(reqFor("m")));
    await assert.rejects(s.client.chat(reqFor("m")), ModelUnavailableError);
    release();
    await Promise.all(running);
    await s.client.chat(reqFor("m"));
  } finally {
    s.done();
  }
});

test("cancel before the call: no fetch, no slot, no failure counted", async () => {
  const s = setup(() => ok());
  try {
    const c = new AbortController();
    c.abort();
    for (let i = 0; i < 10; i++) await assert.rejects(s.client.chat(reqFor("m"), c.signal));
    assert.equal(s.calls.n, 0);
    await s.client.chat(reqFor("m"));
  } finally {
    s.done();
  }
});

test("cancel during backoff: rejects at once, no second fetch, slot freed, not counted as failure", async () => {
  const s = setup(() => new Response("down", { status: 503 }));
  const real = globalThis.fetch;
  try {
    const client = openAiClient(cfg, { retries: 2, breaker: s.breaker, random: () => 0.5 }); // real sleep: 1 s+ backoff
    for (let i = 0; i < 6; i++) {
      const c = new AbortController();
      const p = client.chat(reqFor("m"), c.signal);
      await new Promise((r) => setTimeout(r, 5));
      const started = Date.now();
      c.abort();
      await assert.rejects(p);
      assert.ok(Date.now() - started < 500);
    }
    assert.equal(s.calls.n, 6);
    globalThis.fetch = (async () => ok()) as typeof fetch;
    await client.chat(reqFor("m")); // not tripped, not saturated
  } finally {
    globalThis.fetch = real;
    s.done();
  }
});

test("isolation: a tripped model does not block another model", async () => {
  const s = setup((_n, model) => (model === "a" ? new Response("down", { status: 503 }) : ok()));
  try {
    await trip(s.client, "a");
    await assert.rejects(s.client.chat(reqFor("a")), ModelUnavailableError);
    await s.client.chat(reqFor("b"));
  } finally {
    s.done();
  }
});

test("mixed retry: a 503 then a 401 on every call never opens the breaker", async () => {
  const s = setup((n) => (n % 2 === 1 ? new Response("down", { status: 503 }) : new Response("no", { status: 401 })));
  try {
    const client = openAiClient(cfg, { retries: 1, breaker: s.breaker, random: () => 0.5, sleep: async () => {} });
    for (let i = 0; i < 8; i++) await assert.rejects(client.chat(reqFor("m")), /LLM 401/);
    assert.equal(s.calls.n, 16);
  } finally {
    s.done();
  }
});

test("408 is retried, counts toward the breaker, and recovers via a probe", async () => {
  const s = setup((n) => (n <= 2 ? new Response("slow", { status: 408 }) : n <= 7 ? new Response("slow", { status: 408 }) : ok()));
  try {
    const retrying = openAiClient(cfg, { retries: 1, breaker: createModelBreaker(), random: () => 0.5, sleep: async () => {} });
    await assert.rejects(retrying.chat(reqFor("m")), /LLM 408/);
    assert.equal(s.calls.n, 2); // retried once
    s.calls.n = 2;
    await trip(s.client); // calls 3..7, one attempt each
    await assert.rejects(s.client.chat(reqFor("m")), ModelUnavailableError);
    s.tick(40_000);
    await s.client.chat(reqFor("m")); // probe succeeds
    await s.client.chat(reqFor("m"));
  } finally {
    s.done();
  }
});
