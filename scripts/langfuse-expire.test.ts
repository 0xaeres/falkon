import { test } from "node:test";
import assert from "node:assert/strict";
import { expire } from "./langfuse-expire.js";

const NOW = new Date("2026-12-22T00:00:00.000Z");
const CUTOFF = "2026-11-22T00:00:00.000Z";
const SECRET = "sk-lf-super-secret";
const env = { LANGFUSE_HOST: "http://lf:3000/", LANGFUSE_PUBLIC_KEY: "pk-lf-pub", LANGFUSE_SECRET_KEY: SECRET };
const AUTH = "Basic " + Buffer.from(`pk-lf-pub:${SECRET}`).toString("base64");

type Trace = { id: string; timestamp: string };
const old = (n: number, from = 0): Trace[] => Array.from({ length: n }, (_, i) => ({ id: `t${from + i}`, timestamp: "2026-10-01T00:00:00.000Z" }));

// Fake Langfuse: list honours page/limit/toTimestamp over a mutable store; delete removes ids immediately.
function fake(store: Trace[], opts: { listStatus?: number; failDelete?: (ids: string[]) => boolean; deleteStatus?: number } = {}) {
  const calls: { method: string; url: string; headers: Record<string, string>; body?: any }[] = [];
  const fetch = async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const method = init.method ?? "GET";
    calls.push({ method, url, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (u.pathname === "/api/public/traces" && method === "GET") {
      if (opts.listStatus) return new Response("nope " + SECRET, { status: opts.listStatus });
      const limit = Number(u.searchParams.get("limit"));
      const page = Number(u.searchParams.get("page"));
      const to = u.searchParams.get("toTimestamp")!;
      const rows = store.filter((t) => t.timestamp <= to); // server may be inclusive; the script must still keep the cutoff trace
      return Response.json({ data: rows.slice((page - 1) * limit, page * limit), meta: { page, limit, totalItems: rows.length, totalPages: Math.ceil(rows.length / limit) } });
    }
    if (u.pathname === "/api/public/traces" && method === "DELETE") {
      const ids: string[] = JSON.parse(String(init.body)).traceIds;
      if (opts.deleteStatus) return new Response("", { status: opts.deleteStatus });
      if (opts.failDelete?.(ids)) return new Response("boom", { status: 500 });
      for (const id of ids) store.splice(store.findIndex((t) => t.id === id), 1);
      return new Response(null, { status: 200 });
    }
    return new Response("?", { status: 404 });
  };
  return { fetch, calls };
}

function run(f: ReturnType<typeof fake>, e: Record<string, string | undefined> = env, extra: { maxPages?: number } = {}) {
  const logs: { event: string; severity: string; fields?: any }[] = [];
  const text = () => JSON.stringify(logs);
  return expire({ env: e, fetch: f.fetch, now: () => NOW, log: (severity, event, fields) => logs.push({ severity, event, fields }), ...extra }).then((r) => ({ r, logs, text }));
}

test("empty project: nothing deleted, exit 0", async () => {
  const f = fake([]);
  const { r, logs } = await run(f);
  assert.deepEqual(r, { exitCode: 0, deleted: 0, failed: 0 });
  assert.equal(f.calls.filter((c) => c.method === "DELETE").length, 0);
  assert.equal(logs.at(-1)!.fields.deleted, 0);
});

for (const [name, e] of [
  ["keys absent", { LANGFUSE_HOST: "http://lf:3000" }],
  ["keys empty", { LANGFUSE_HOST: "http://lf:3000", LANGFUSE_PUBLIC_KEY: "", LANGFUSE_SECRET_KEY: "" }],
  ["host empty", { ...env, LANGFUSE_HOST: "" }],
] as const) {
  test(`${name}: one warning, no request, exit 0`, async () => {
    const f = fake(old(3));
    const { r, logs } = await run(f, e);
    assert.equal(r.exitCode, 0);
    assert.equal(f.calls.length, 0);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].severity, "warn");
  });
}

test("rotated key (401): exit nonzero, logs status and endpoint, never the key", async () => {
  const f = fake(old(3), { listStatus: 401 });
  const { r, text } = await run(f);
  assert.equal(r.exitCode, 1);
  assert.match(text(), /401/);
  assert.match(text(), /\/api\/public\/traces/);
  assert.ok(!text().includes(SECRET) && !text().includes("pk-lf-pub") && !text().includes(AUTH) && !text().includes("Basic "));
});

test("403 on delete is fatal and does not keep deleting", async () => {
  const f = fake(old(120), { deleteStatus: 403 });
  const { r } = await run(f);
  assert.equal(r.exitCode, 1);
  assert.equal(f.calls.filter((c) => c.method === "DELETE").length, 1);
});

test("API error (500) on list: exit nonzero", async () => {
  const { r } = await run(fake(old(1), { listStatus: 500 }));
  assert.equal(r.exitCode, 1);
});

test("more than one page of old traces: all deleted, Basic auth sent", async () => {
  const store = old(120);
  const f = fake(store);
  const { r } = await run(f);
  assert.deepEqual(r, { exitCode: 0, deleted: 120, failed: 0 });
  assert.equal(store.length, 0);
  const lists = f.calls.filter((c) => c.method === "GET");
  assert.deepEqual(lists.map((c) => new URL(c.url).searchParams.get("page")), ["1", "2", "3"]);
  assert.ok(lists.every((c) => c.headers.Authorization === AUTH));
  assert.ok(lists.every((c) => new URL(c.url).searchParams.get("toTimestamp") === CUTOFF));
});

test("trace exactly at the cutoff is kept; one older is deleted", async () => {
  const store = [{ id: "edge", timestamp: CUTOFF }, { id: "older", timestamp: "2026-11-21T23:59:59.999Z" }, { id: "fresh", timestamp: "2026-12-21T00:00:00.000Z" }];
  const { r } = await run(fake(store));
  assert.equal(r.deleted, 1);
  assert.deepEqual(store.map((t) => t.id), ["edge", "fresh"]);
});

test("partial delete failure: other batches still deleted, exit nonzero with count, terminates", async () => {
  const store = old(150);
  const f = fake(store, { failDelete: (ids) => ids.includes("t0") });
  const { r, logs } = await run(f);
  assert.equal(r.exitCode, 1);
  assert.equal(r.deleted, 100);
  assert.equal(r.failed, 50);
  assert.equal(store.length, 50);
  assert.equal(logs.at(-1)!.fields.failed, 50);
});

test("page size bounded to 50 per list and per delete", async () => {
  const f = fake(old(120));
  await run(f);
  for (const c of f.calls) {
    if (c.method === "GET") assert.equal(new URL(c.url).searchParams.get("limit"), "50");
    else assert.ok(c.body.traceIds.length <= 50);
  }
});

test("page cap: a server that never drops deleted traces stops at maxPages", async () => {
  const stuck = { ...fake([]) };
  let lists = 0;
  stuck.fetch = async (_u: string, init: RequestInit = {}) => {
    if (init.method === "DELETE") return new Response(null, { status: 200 });
    lists++;
    return Response.json({ data: old(50, lists * 50), meta: { totalPages: 1e6 } });
  };
  const { r } = await run(stuck, env, { maxPages: 5 });
  assert.equal(lists, 5);
  assert.equal(r.exitCode, 1);
});

test("asynchronous server delete, 1000 old traces: each distinct id deleted once, exit 0, bounded calls", async () => {
  const f = fake(old(1000));
  const real = f.fetch;
  const sent: string[] = [];
  f.fetch = async (u: string, i: RequestInit = {}) => {
    if (i.method !== "DELETE") return real(u, i);
    sent.push(...JSON.parse(String(i.body)).traceIds);
    return new Response(null, { status: 200 }); // accepted, but traces stay listed
  };
  const { r } = await run(f);
  assert.deepEqual(r, { exitCode: 0, deleted: 1000, failed: 0 });
  assert.deepEqual([...sent].sort(), old(1000).map((t) => t.id).sort());
  assert.equal(f.calls.filter((c) => c.method === "GET").length, 20);
});

for (const [name, res] of [
  ["malformed 200 body", () => new Response("{not json " + SECRET)],
  ["valid json without data/meta", () => Response.json({ error: "oops" })],
  ["data without meta.totalPages", () => Response.json({ data: [] })],
] as const) {
  test(`${name}: exit nonzero, no key in logs, nothing deleted`, async () => {
    const f = fake(old(3));
    f.fetch = async () => res();
    const { r, text } = await run(f);
    assert.equal(r.exitCode, 1);
    assert.match(text(), /GET \/api\/public\/traces/);
    assert.match(text(), /200/);
    assert.ok(!text().includes(SECRET) && !text().includes("pk-lf-pub") && !text().includes("Basic "));
  });
}

test("network error text never leaks the key", async () => {
  const f = fake([]);
  f.fetch = async () => { throw new Error(`connect failed with ${AUTH} ${SECRET}`); };
  const { r, text } = await run(f);
  assert.equal(r.exitCode, 1);
  assert.ok(!text().includes(SECRET) && !text().includes("Basic "));
});
