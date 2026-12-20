import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApp } from "../app";
import { captureBetaTurn, createLangfuse } from "./langfuse";

const SECRET = "x".repeat(40);
const ACCOUNT = "acct-123e4567";
const EMAIL = "tester@example.com";
const turn = (o: Record<string, unknown> = {}) => ({
  owner: "beta:" + ACCOUNT,
  threadId: "thread-1",
  input: "key sk-abcdef123456 Bearer abc.def password=hunter2 Cookie: sid=zzz",
  messages: [
    { role: "user", parts: [{ type: "text", text: "q" }] },
    { role: "assistant", parts: [{ type: "text", text: "answer sk-live999999 password=hunter3 Authorization: Bearer tok123" }],
      metadata: { modelName: "m1", totalInputTokens: 11, totalOutputTokens: 7, totalTokens: 18 } },
  ],
  ...o,
});

type Mode = { status?: number; hang?: boolean; body?: string; hangBody?: boolean; location?: string };
async function fake(mode: Mode = {}) {
  const requests: { auth?: string; body: string }[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      requests.push({ auth: req.headers.authorization, body });
      if (mode.hang) return;
      if (mode.location) return void res.writeHead(302, { location: mode.location }).end();
      res.writeHead(mode.status ?? 200);
      if (mode.hangBody) res.write("{");
      else res.end(mode.body ?? "{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { requests, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
const env = (url: string) => ({ LANGFUSE_HOST: url, LANGFUSE_PUBLIC_KEY: "pk-lf-fake", LANGFUSE_SECRET_KEY: "sk-lf-fake", BETTER_AUTH_SECRET: SECRET });
const make = (e: Record<string, string | undefined>, o: Parameters<typeof createLangfuse>[1] = {}) => {
  const logs: { event: string; fields?: Record<string, unknown> }[] = [];
  return { logs, lf: createLangfuse(e, { log: (event, fields) => logs.push({ event, fields }), ...o }) };
};

test("scrubbed content, pseudonymous account, counts as metadata, keys as basic auth", async () => {
  const s = await fake();
  try {
    const { lf } = make(env(s.url));
    lf.capture(turn({ traceId: "ab".repeat(16) }));
    assert.equal(await lf.flush(2000), true);
    assert.equal(s.requests.length, 1);
    const { auth, body } = s.requests[0]!;
    assert.equal(auth, "Basic " + Buffer.from("pk-lf-fake:sk-lf-fake").toString("base64"));
    for (const leak of ["sk-abcdef123456", "abc.def", "hunter2", "hunter3", "sid=zzz", "sk-live999999", "tok123", ACCOUNT, EMAIL]) assert.ok(!body.includes(leak), leak);
    const t = JSON.parse(body).batch[0].body;
    assert.match(t.input, /\[REDACTED\]/);
    assert.match(t.output, /\[REDACTED\]/);
    assert.match(t.userId, /^[0-9a-f]{64}$/);
    assert.equal(t.sessionId, "thread-1");
    assert.equal(t.id, "ab".repeat(16));
    assert.deepEqual(t.metadata, { outcome: "ok", model: "m1", inputUnits: 11, outputUnits: 7 });
  } finally { s.close(); }
});

test("pseudonym is stable per account and key, differs across accounts and secrets", async () => {
  const bodies: string[] = [];
  const fetch = async (_u: string, i: RequestInit) => { bodies.push(i.body as string); return new Response("{}"); };
  const a = make(env("http://x"), { fetch }).lf;
  const b = make({ ...env("http://x"), BETTER_AUTH_SECRET: "y".repeat(40) }, { fetch }).lf;
  a.capture(turn()); a.capture(turn()); a.capture(turn({ owner: "beta:other" })); b.capture(turn());
  await a.flush(1000); await b.flush(1000);
  const ids = bodies.map((x) => JSON.parse(x).batch[0].body.userId);
  assert.equal(ids[0], ids[1]);
  assert.notEqual(ids[0], ids[2]);
  assert.notEqual(ids[0], ids[3]);
});

test("operator, MCP and unknown owners are not exported", async () => {
  const s = await fake();
  try {
    const { lf, logs } = make(env(s.url));
    for (const owner of ["ui", undefined, "beta:", "anonymous"]) lf.capture(turn({ owner }));
    await lf.flush(500);
    assert.equal(s.requests.length, 0);
    assert.equal(logs.length, 0);
  } finally { s.close(); }
});

test("missing, empty or bad keys: no network call, one warning", async () => {
  const bad = [{ ...env("http://x"), LANGFUSE_PUBLIC_KEY: undefined }, { ...env("http://x"), LANGFUSE_SECRET_KEY: "" }, { ...env("not a url") }, {}];
  for (const e of bad) {
    let calls = 0;
    const { lf, logs } = make(e, { fetch: async () => { calls++; return new Response("{}"); } });
    for (let i = 0; i < 5; i++) lf.capture(turn());
    await lf.flush(200);
    assert.equal(calls, 0);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.event, "langfuse_export_disabled");
  }
});

test("401 disables with one warning and later turns make no call", async () => {
  const s = await fake({ status: 401 });
  try {
    const { lf, logs } = make(env(s.url));
    lf.capture(turn());
    await lf.flush(2000);
    for (let i = 0; i < 5; i++) lf.capture(turn());
    await lf.flush(2000);
    assert.equal(s.requests.length, 1);
    assert.equal(lf.disabled, true);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.fields?.status, 401);
  } finally { s.close(); }
});

test("403 also disables", async () => {
  const s = await fake({ status: 403 });
  try {
    const { lf } = make(env(s.url));
    lf.capture(turn());
    await lf.flush(2000);
    assert.equal(lf.disabled, true);
  } finally { s.close(); }
});

test("a hanging endpoint never delays capture and the export times out", async () => {
  const s = await fake({ hang: true });
  try {
    const { lf, logs } = make(env(s.url), { timeoutMs: 100 });
    const t0 = performance.now();
    lf.capture(turn());
    assert.ok(performance.now() - t0 < 50, "capture is synchronous and cheap");
    assert.equal(await lf.flush(2000), true);
    assert.equal(lf.timedOut, 1);
    assert.equal(lf.dropped, 1);
    assert.equal(logs.length, 1);
  } finally { s.close(); }
});

test("an outage pauses the whole backlog at the send boundary and logs once", async () => {
  let calls = 0;
  let clock = 0;
  const { lf, logs } = make(env("http://x"), { now: () => clock, fetch: async () => { calls++; throw new Error("ECONNREFUSED sk-leaky"); } });
  for (let i = 0; i < 10; i++) lf.capture(turn()); // no flush between: all ten are queued behind the first
  await lf.flush(2000);
  assert.equal(calls, 1);
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0], { event: "langfuse_export_failed", fields: { reason: "export failed" } });
  assert.equal(lf.dropped, 10);
  clock += 2_000;
  lf.capture(turn());
  await lf.flush(500);
  assert.equal(calls, 2, "exports resume once the pause ends");
});

test("redirects are never followed", async () => {
  const target = await fake();
  const s = await fake({ status: 302, location: target.url });
  try {
    const { lf, logs } = make(env(s.url));
    lf.capture(turn());
    await lf.flush(2000);
    assert.equal(s.requests.length, 1);
    assert.equal(target.requests.length, 0);
    assert.equal(logs.length, 1);
  } finally { s.close(); target.close(); }
});

test("a 207 with errors is a failed export with one warning; a clean 207 is fine", async () => {
  const bad = await fake({ status: 207, body: JSON.stringify({ successes: [], errors: [{ id: "x", status: 400, message: "bad sk-leak" }] }) });
  const good = await fake({ status: 207, body: JSON.stringify({ successes: [{ id: "x", status: 201 }], errors: [] }) });
  try {
    const b = make(env(bad.url));
    b.lf.capture(turn()); await b.lf.flush(2000);
    assert.equal(b.lf.dropped, 1);
    assert.deepEqual(b.logs.map((l) => l.event), ["langfuse_export_failed"]);
    assert.equal(JSON.stringify(b.logs).includes("sk-leak"), false);
    const g = make(env(good.url));
    g.lf.capture(turn()); await g.lf.flush(2000);
    assert.equal(g.lf.dropped, 0);
    assert.equal(g.logs.length, 0);
  } finally { bad.close(); good.close(); }
});

test("a response body that never ends is cut at the deadline", async () => {
  const s = await fake({ hangBody: true });
  try {
    const { lf, logs } = make(env(s.url), { timeoutMs: 100 });
    lf.capture(turn());
    assert.equal(await lf.flush(2000), true);
    assert.equal(lf.timedOut, 1);
    assert.equal(logs.length, 1);
  } finally { s.close(); }
});

test("a multi-megabyte answer is capped before it is joined or sent", async () => {
  const bodies: string[] = [];
  const { lf } = make(env("http://x"), { fetch: async (_u, i) => { bodies.push(i.body as string); return new Response("{}"); } });
  const huge = "a".repeat(8 * 1024 * 1024);
  const parts = Array.from({ length: 40 }, () => ({ type: "text", text: huge }));
  const t0 = performance.now();
  lf.capture(turn({ input: huge, messages: [{ role: "assistant", parts, metadata: {} }] }));
  assert.ok(performance.now() - t0 < 250, "capture stays cheap");
  await lf.flush(2000);
  assert.equal(bodies.length, 1);
  assert.ok(bodies[0]!.length < 200 * 1024, "payload is bounded: " + bodies[0]!.length);
});

test("outcome: stopped, provider failure (no answer) and partial are marked, a finished answer is ok", async () => {
  const bodies: string[] = [];
  const { lf } = make(env("http://x"), { fetch: async (_u, i) => { bodies.push(i.body as string); return new Response("{}"); } });
  const answer = (metadata: object) => [{ role: "assistant", parts: [{ type: "text", text: "partial words" }], metadata }];
  lf.capture(turn({ stopped: true, messages: answer({}) }));
  lf.capture(turn({ messages: [{ role: "assistant", parts: [], metadata: { totalOutputTokens: 0 } }] }));
  lf.capture(turn({ messages: answer({}) }));
  lf.capture(turn({ messages: answer({ totalOutputTokens: 3 }) }));
  await lf.flush(2000);
  assert.deepEqual(bodies.map((b) => JSON.parse(b).batch[0].body.metadata.outcome), ["stopped", "error", "partial", "ok"]);
});

test("shutdown hook flushes queued exports; app.close runs it", async () => {
  const s = await fake();
  Object.assign(process.env, env(s.url));
  try {
    captureBetaTurn(turn());
    const app = await createApp({ find: async () => undefined } as never, { post: async () => new Response(null), delete: async () => new Response(null) });
    await app.close();
    assert.equal(s.requests.length, 1);
  } finally { s.close(); for (const k of Object.keys(env(""))) delete process.env[k]; }
});

test("a full queue drops and counts without blocking", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const { lf } = make(env("http://x"), { capacity: 2, fetch: async () => { await held; return new Response("{}"); } });
  for (let i = 0; i < 5; i++) lf.capture(turn());
  assert.equal(lf.dropped, 3);
  release();
  await lf.flush(1000);
});

test("shutdown flush honors its timeout", async () => {
  const s = await fake({ hang: true });
  try {
    const { lf } = make(env(s.url), { timeoutMs: 5_000 });
    lf.capture(turn());
    const t0 = performance.now();
    assert.equal(await lf.flush(100), false);
    assert.ok(performance.now() - t0 < 1000);
  } finally { s.close(); }
});

test("a malformed turn never throws", () => {
  const { lf } = make(env("http://x"), { fetch: async () => (new Response("{}")) });
  assert.doesNotThrow(() => lf.capture({ owner: "beta:a", threadId: "t", input: "q", messages: null as never }));
});
