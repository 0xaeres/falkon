import "next/dist/server/node-environment-baseline.js";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test, mock } from "node:test";

// A fake of the engine's PUT /connections/:id/token with its real answers (apps/api/src/connections.ts, request.ts):
// it stores a token only when the code host accepts it, and answers with the whole connection record.
const CONNECTION = "conn-1";
let stored = "old-token";
let mode: "ok" | "refused" | "unreachable" | "sync-fails" | "leaky" = "ok";
const seen: { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
const engine = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  seen.push({ method: req.method, url: req.url, headers: req.headers, body });
  const send = (status: number, value: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  const fail = (status: number, message: string) => send(status, { statusCode: status, errorCode: "X", message });
  if (req.url !== `/connections/${CONNECTION}/token`) return fail(404, "Connection not found.");
  const { token } = JSON.parse(body);
  if (mode === "refused") return fail(422, "The code host rejected this token.");
  if (mode === "unreachable") return fail(502, "The code host could not be reached.");
  if (mode === "leaky") return fail(400, `Unrecognized key: "${token}"`);
  stored = token;
  return send(200, { id: CONNECTION, host: "github.com", provider: "github", createdAt: "2026-12-25T10:00:00.000Z", lastCheckedAt: null, status: "failed", scopes: ["repo"] });
});
before(async () => {
  await new Promise<void>((resolve) => engine.listen(0, "127.0.0.1", resolve));
  process.env.ENGINE_URL = `http://127.0.0.1:${(engine.address() as AddressInfo).port}`;
  process.env.ENGINE_ADMIN_TOKEN = "admin-token-for-test";
});
after(() => engine.close());

const { PUT } = await import("../src/app/api/connections/[connectionId]/token/route");
const { createRepair } = await import("../src/features/status/repair");
const { api, ApiError } = await import("../src/lib/api/client");

const put = (value: unknown, id = CONNECTION, raw?: string) =>
  PUT(new Request("http://localhost/api/x", { method: "PUT", body: raw ?? JSON.stringify(value) }), { params: Promise.resolve({ connectionId: id }) });

const MARK = "MARK_secret_7781";
const logged: string[] = [];
const sent: { url: string; method: string; body: string }[] = [];
let syncs = 0;
const realFetch = globalThis.fetch;
beforeEach(() => {
  stored = "old-token";
  mode = "ok";
  syncs = 0;
  seen.length = sent.length = logged.length = 0;
  mock.restoreAll();
  for (const level of ["log", "info", "warn", "error", "debug"] as const)
    mock.method(console, level, (...args: unknown[]) => void logged.push(args.map(String).join(" ")));
  // The browser's side: the UI's own route answers the client's call.
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (!String(url).startsWith("/api/")) return realFetch(url, init);
    sent.push({ url: String(url), method: init.method ?? "GET", body: String(init.body) });
    const id = decodeURIComponent(String(url).split("/")[3]!);
    return PUT(new Request("http://localhost" + url, init), { params: Promise.resolve({ connectionId: id }) });
  });
});

function wired(ports: Parameters<ReturnType<typeof createRepair>["submit"]>[1]) {
  const repair = createRepair("github.com");
  return { get: repair.get, leave: () => repair.leave(), typed: () => repair.typed(), submit: (token: string) => repair.submit(token, ports), retry: () => repair.retry(ports) };
}

/** The dialog's own wiring, with the real client, route and engine call; only the sync is counted. */
function dialog(connectionId = CONNECTION) {
  let done = 0;
  const repair = wired({
    save: (token) => api.replaceToken(connectionId, token),
    sync: async () => {
      syncs++;
      if (mode === "sync-fails") throw new ApiError("Falkon is unavailable. Try again.", 502);
    },
    done: () => void done++,
  });
  return { repair, done: () => done };
}

test("empty, or only spaces: nothing is sent", async () => {
  for (const token of ["", "   "]) {
    const { repair } = dialog();
    await repair.submit(token);
    assert.equal(repair.get().step, "idle");
    assert.match(repair.get().failure, /Paste the new token/);
  }
  assert.equal(sent.length, 0);
  assert.equal((await put({ token: "  " })).status, 400);
  assert.equal(seen.length, 0);
});

test("one character and 200 characters are sent; 201 is not, by the dialog or by the route", async () => {
  for (const token of ["x", "t".repeat(200)]) {
    await dialog().repair.submit(token);
    assert.equal(stored, token);
  }
  const before = sent.length;
  const { repair } = dialog();
  await repair.submit("t".repeat(201));
  assert.match(repair.get().failure, /201 characters.*200/);
  assert.equal(sent.length, before);
  const res = await put({ token: "t".repeat(201) });
  assert.equal(res.status, 400);
  assert.equal(seen.length, 2);
});

test("spaces around the token are trimmed, in the dialog and in the route", async () => {
  await dialog().repair.submit(`  ${MARK}\n `);
  assert.equal(stored, MARK);
  assert.equal(sent[0]!.body, JSON.stringify({ token: MARK }));
  await put({ token: "  spaced  " });
  assert.equal(stored, "spaced");
  // The limit is on what is left after trimming.
  assert.equal((await put({ token: ` ${"t".repeat(200)} ` })).status, 204);
});

test("accepted: one PUT, then exactly one sync, then the dialog is done", async () => {
  const { repair, done } = dialog();
  await repair.submit(MARK);
  assert.deepEqual(sent, [{ url: `/api/connections/${CONNECTION}/token`, method: "PUT", body: JSON.stringify({ token: MARK }) }]);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.method, "PUT");
  assert.equal(seen[0]!.headers.authorization, "Bearer admin-token-for-test");
  assert.equal(syncs, 1);
  assert.equal(done(), 1);
});

test("the route answers with no content: not the engine's record, not the token", async () => {
  const res = await put({ token: MARK });
  assert.equal(res.status, 204);
  assert.equal(await res.text(), "");
});

test("refused: the old token stays, nothing else happens, and the dialog says so", async () => {
  mode = "refused";
  const { repair, done } = dialog();
  await repair.submit(MARK);
  assert.equal(stored, "old-token");
  assert.equal(repair.get().step, "idle");
  assert.match(repair.get().failure, /github\.com refused this token.*old token is still in place/i);
  assert.equal(seen.length, 1);
  assert.equal(syncs, 0);
  assert.equal(done(), 0);
});

test("host unreachable: says nothing was changed", async () => {
  mode = "unreachable";
  const { repair } = dialog();
  await repair.submit(MARK);
  assert.equal(stored, "old-token");
  assert.match(repair.get().failure, /reach github\.com.*nothing was changed/i);
  assert.equal(syncs, 0);
});

test("an answer that never came: does not claim that nothing changed", async () => {
  const repair = wired({
    save: async () => {
      throw new DOMException("timed out", "TimeoutError");
    },
    sync: async () => void syncs++,
    done: () => {},
  });
  await repair.submit(MARK);
  assert.match(repair.get().failure, /couldn’t confirm/);
  assert.doesNotMatch(repair.get().failure, /nothing (was )?changed/i);
  assert.equal(syncs, 0);
});

test("saved but the sync request fails: says it is saved, and Try again only syncs", async () => {
  mode = "sync-fails";
  const { repair, done } = dialog();
  await repair.submit(MARK);
  assert.equal(repair.get().step, "unsynced");
  assert.equal(done(), 0);
  await repair.submit(MARK); // Enter again must not ask for, or send, a token
  assert.equal(sent.length, 1);
  mode = "ok";
  await Promise.all([repair.retry(), repair.retry()]);
  assert.equal(syncs, 2);
  assert.equal(sent.length, 1);
  assert.equal(done(), 1);
});

test("double click, or Enter and a click: one request and one sync", async () => {
  const { repair } = dialog();
  await Promise.all([repair.submit(MARK), repair.submit(MARK)]);
  assert.equal(sent.length, 1);
  assert.equal(syncs, 1);
});

test("an unknown connection says what to do, and a malformed id never reaches the engine", async () => {
  const { repair } = dialog("gone");
  await repair.submit(MARK);
  assert.match(repair.get().failure, /nothing was changed.*Reload the page/i);
  assert.equal(syncs, 0);
  const before = seen.length;
  for (const id of ["", ".", "..", "x".repeat(101)]) assert.equal((await put({ token: MARK }, id)).status, 400, id);
  assert.equal(seen.length, before);
});

test("an id cannot name another engine path", async () => {
  await put({ token: MARK }, "a/../b");
  assert.equal(seen.at(-1)!.url, "/connections/a%2F..%2Fb/token");
});

test("extra fields, a wrong shape, bad JSON and a large body are refused, and no answer repeats what was sent", async () => {
  const bodies = [
    JSON.stringify({ token: MARK, host: "https://evil.example" }),
    JSON.stringify({ token: "ok", [MARK]: 1 }),
    JSON.stringify({ token: [MARK] }),
    JSON.stringify(MARK),
    "{}",
    `{"token": ${MARK}`,
    MARK,
  ];
  for (const raw of bodies) {
    const res = await put(null, CONNECTION, raw);
    assert.equal(res.status, 400, raw);
    assert.ok(!(await res.text()).includes("MARK"), raw);
  }
  const big = await put({ token: MARK.repeat(2000) });
  assert.equal(big.status, 413);
  assert.ok(!(await big.text()).includes("MARK"));
  assert.equal(seen.length, 0);
});

test("whatever the engine answers, the token is in no response, log line, address or message", async () => {
  for (const next of ["ok", "refused", "unreachable", "leaky", "sync-fails"] as const) {
    mode = next;
    const res = await put({ token: MARK });
    assert.ok(!(await res.text()).includes(MARK), next);
    const { repair } = dialog();
    await repair.submit(MARK);
    assert.ok(!JSON.stringify(repair.get()).includes(MARK), next);
  }
  assert.ok(!logged.join("\n").includes(MARK), logged.join("\n"));
  for (const call of [...seen.map((c) => c.url), ...sent.map((c) => c.url)]) assert.ok(!call!.includes(MARK));
});

test("beta: the route sends the visitor's own cookie and origin, never the admin token, and passes the refusal on", async (t) => {
  process.env.FALKON_BETA_PRODUCT = "core";
  t.after(() => delete process.env.FALKON_BETA_PRODUCT);
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
  const headers = new Headers({ cookie: "session=tester", origin: "https://falkon.example", "sec-fetch-site": "same-origin" });
  const res = await workAsyncStorage.run({ route: "/api" } as never, () =>
    workUnitAsyncStorage.run({ type: "request", phase: "action", headers } as never, () => put({ token: MARK }, "other")),
  );
  assert.equal(res.status, 404);
  const call = seen.at(-1)!;
  assert.equal(call.headers.authorization, undefined);
  assert.equal(call.headers.cookie, "session=tester");
  assert.equal(call.headers.origin, "https://falkon.example");
  assert.equal(call.headers["x-falkon-beta-product"], "core");
});

test("a redirect is never followed, so the token goes nowhere else, and only 204 counts as saved", async (t) => {
  const hits: string[] = [];
  let answer = 307;
  const ui = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    hits.push(`${req.url} ${body}`);
    if (req.url === "/elsewhere") return void res.writeHead(204).end();
    if (answer === 200) return void res.writeHead(200, { "content-type": "text/html" }).end("<h1>Sign in</h1>");
    res.writeHead(answer, { location: "/elsewhere" }).end();
  });
  await new Promise<void>((resolve) => ui.listen(0, "127.0.0.1", resolve));
  t.after(() => ui.close());
  const origin = `http://127.0.0.1:${(ui.address() as AddressInfo).port}`;
  mock.restoreAll();
  mock.method(globalThis, "fetch", (url: string, init: RequestInit) => realFetch(origin + url, init));
  for (answer of [307, 308, 200]) {
    const { repair, done } = dialog();
    await repair.submit(MARK);
    assert.match(repair.get().failure, /couldn’t confirm/, String(answer));
    assert.equal(done(), 0);
  }
  await assert.rejects(api.connect({ token: MARK }));
  answer = 307;
  await assert.rejects(api.connect({ token: MARK }));
  assert.equal(syncs, 0);
  assert.ok(!hits.some((hit) => hit.startsWith("/elsewhere")), hits.join("\n"));
});

test("a lost answer to the sync request does not claim that no sync started; a refusal does", async () => {
  const unsynced = async (error: unknown) => {
    const repair = wired({ save: async () => {}, sync: async () => Promise.reject(error), done: () => {} });
    await repair.submit(MARK);
    assert.equal(repair.get().step, "unsynced");
    return repair.get().failure;
  };
  for (const lost of [new TypeError("Failed to fetch"), new DOMException("timed out", "TimeoutError"), new ApiError("Falkon is unavailable. Try again.", 503)]) {
    const text = await unsynced(lost);
    assert.match(text, /saved.*could not confirm that it started reading again/);
    assert.doesNotMatch(text, /did not start/);
  }
  assert.match(await unsynced(new ApiError("Not allowed.", 403)), /saved, but Falkon did not start reading again/);
});

test("Try again tells the page it is asking again, so the page looks before it sends", async () => {
  const asked: boolean[] = [];
  const repair = wired({
    save: async () => {},
    sync: async (again) => {
      asked.push(again);
      if (!again) throw new TypeError("Failed to fetch");
    },
    done: () => {},
  });
  await repair.submit(MARK);
  await repair.retry();
  assert.deepEqual(asked, [false, true]);
});

test("leaving while checking: no sync, nothing done, and no failure on the way back", async () => {
  for (const refused of [false, true]) {
    let settle!: () => void;
    let done = 0;
    const repair = wired({
      save: () => new Promise<void>((resolve, reject) => (settle = () => (refused ? reject(new ApiError("x", 422)) : resolve()))),
      sync: async () => void syncs++,
      done: () => void done++,
    });
    const sent = repair.submit(MARK);
    repair.leave();
    settle();
    await sent;
    assert.deepEqual(repair.get(), { step: "idle", failure: "" });
    assert.equal(syncs + done, 0);
  }
});

test("leaving while the sync request is under way: its late answer changes nothing", async () => {
  for (const fails of [false, true]) {
    let settle!: () => void;
    let done = 0;
    const repair = wired({
      save: async () => {},
      sync: () => new Promise<void>((resolve, reject) => (settle = () => (fails ? reject(new TypeError("x")) : resolve()))),
      done: () => void done++,
    });
    const sent = repair.submit(MARK);
    await new Promise((resolve) => setImmediate(resolve));
    repair.leave();
    settle();
    await sent;
    assert.deepEqual(repair.get(), { step: "idle", failure: "" });
    assert.equal(done, 0);
  }
});

test("typing after a refusal takes the error away", async () => {
  mode = "refused";
  const { repair } = dialog();
  await repair.submit(MARK);
  assert.ok(repair.get().failure);
  repair.typed();
  assert.deepEqual(repair.get(), { step: "idle", failure: "" });
});
