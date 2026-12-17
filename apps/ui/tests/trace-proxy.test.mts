import "next/dist/server/node-environment-baseline.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server.js";
import { workAsyncStorage, type WorkStore } from "next/dist/server/app-render/work-async-storage.external.js";
import { workUnitAsyncStorage, type RequestStore } from "next/dist/server/app-render/work-unit-async-storage.external.js";
import { GET } from "../src/app/api/products/route";
import { verdicts } from "../src/lib/sessionVerdicts";
import { proxy } from "../src/proxy";

const knownParent = "00-aabbccddeeff00112233445566778899-1122334455667788-01";

test("proxy trace context reaches the verdict fetch and downstream engine calls", async (t) => {
  process.env.ENGINE_URL = "http://engine.invalid";
  process.env.FALKON_BETA_PRODUCT = "core";
  process.env.ENGINE_ADMIN_TOKEN = "test-token";
  t.after(() => {
    delete process.env.ENGINE_URL;
    delete process.env.FALKON_BETA_PRODUCT;
    delete process.env.ENGINE_ADMIN_TOKEN;
    verdicts.clear();
  });
  const outgoing: [string, string | null][] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    outgoing.push([new URL(url).pathname, new Headers(init.headers).get("traceparent")]);
    return Response.json({ product: "core", operator: true, noticeAccepted: true });
  });
  const callEngine = (path: string, headers: Headers) =>
    workAsyncStorage.run({ route: path } as WorkStore, () =>
      workUnitAsyncStorage.run({ type: "request", phase: "action", headers } as RequestStore, GET),
    );
  let malformedReplacement: string | undefined;
  for (const [path, parent, cookie] of [
    ["/core/status", knownParent, "session=shared"],
    ["/core/status", undefined, "session=shared"],
    ["/core/status", "malformed", "session=other"],
    ["/api/products", undefined, "session=shared"],
  ] as const) {
    const req = new NextRequest(`http://localhost${path}`, {
      headers: { cookie, ...(parent && { traceparent: parent }) },
    });
    const response = await proxy(req);
    assert.equal(response.status, 200);
    const traceparent = response.headers.get("x-middleware-request-traceparent");
    assert.match(traceparent ?? "", /^00-[a-f0-9]{32}-[a-f0-9]{16}-01$/);
    if (parent === knownParent) assert.equal(traceparent, knownParent);
    else assert.notEqual(traceparent, knownParent);
    if (parent === "malformed") malformedReplacement = traceparent!;

    // Populate the request headers that Next exposes to the route after Proxy.
    const headers = new Headers(req.headers);
    headers.set("traceparent", traceparent!);
    assert.equal((await callEngine(path, headers)).status, 200);
    assert.deepEqual(outgoing.at(-1), ["/ui/products", traceparent]);
  }
  assert.deepEqual(outgoing.filter(([path]) => path === "/ui/beta/session"), [
    ["/ui/beta/session", knownParent],
    ["/ui/beta/session", malformedReplacement],
  ]);

  delete process.env.FALKON_BETA_PRODUCT;
  const path = "/api/products";
  const headers = new Headers({ traceparent: knownParent });
  const response = await proxy(new NextRequest(`http://localhost${path}`, { headers }));
  assert.equal(response.headers.get("x-middleware-request-traceparent"), knownParent);
  assert.equal((await callEngine(path, headers)).status, 200);
  assert.deepEqual(outgoing.at(-1), ["/ui/products", knownParent]);
});
