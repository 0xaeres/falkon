import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { withJobTraceparent } from "@falkon/shared";
import { createAdminApp } from "../admin";
import { createApp } from "../app";
import { metrics } from "./runtime";

async function listen(app: Awaited<ReturnType<typeof createApp>>) {
  await app.listen(0, "127.0.0.1");
  return `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
}

const token = "a".repeat(40);
const authorization = `Bearer ${token}`;
const registry = { find: async () => ({ id: 123451, repoNames: ["private-repository"] }) };
const mcp = { post: async () => new Response("ok"), delete: async () => new Response(null, { status: 204 }) };

test("requests with different identifiers aggregate under the framework route template", async (t) => {
  const app = await createApp(registry, mcp, { env: {} });
  const admin = await createAdminApp(token, {});
  t.after(async () => { await Promise.all([app.close(), admin.close()]); });
  const [base, adminBase] = await Promise.all([listen(app), listen(admin)]);
  for (const product of ["private-thread-a", "private-thread-b"]) {
    const response = await fetch(`${base}/mcp/${product}`, { method: "POST" });
    assert.equal(await response.text(), "ok");
  }
  assert.equal((await fetch(`${base}/metrics`, { headers: { authorization } })).status, 404);
  assert.equal((await fetch(`${base}/missing-route`)).status, 404);
  const scrape = await fetch(`${adminBase}/metrics`, { headers: { authorization } }).then((r) => r.text());
  assert.match(scrape, /falkon_http_requests_total\{service="api",route="\/mcp\/:product",outcome="success"\} 2\n/);
  assert.match(scrape, /falkon_http_requests_total\{service="api",route="other",outcome="client_error"\} 2\n/);
  await t.test("request outcomes replace the redundant HTTP error counter", () => {
    assert.doesNotMatch(scrape, /falkon_http_errors_total/);
  });
  await t.test("duration buckets cover short requests and long SSE streams", () => {
    for (const bucket of [0.005, 10, 30, 60, 120, 300, 600]) {
      assert.match(scrape, new RegExp(`falkon_http_request_duration_seconds_bucket\\{[^\\n]*le="${bucket}"`), `missing ${bucket}s bucket`);
    }
  });
  assert.doesNotMatch(scrape, /private-thread-|private-repository|123451|(?:user|repo|thread|trace)(?:_?id)?="/i);
});

test("a collection error affects only the scrape", async (t) => {
  const app = await createApp(registry, mcp, { env: {} });
  const admin = await createAdminApp(token, {});
  t.after(async () => { await Promise.all([app.close(), admin.close()]); });
  const [base, adminBase] = await Promise.all([listen(app), listen(admin)]);
  t.mock.method(metrics, "metrics", async () => { throw new Error("collection failed"); });
  assert.equal((await fetch(`${adminBase}/metrics`, { headers: { authorization } })).status, 503);
  const response = await fetch(`${base}/mcp/core`, { method: "POST" });
  assert.equal(await response.text(), "ok");
});

test("an API handler can inject the request trace into job data", async (t) => {
  const traceId = "aabbccddeeff00112233445566778899";
  const parent = "1122334455667788";
  const app = await createApp(registry, {
    ...mcp,
    post: async () => Response.json(withJobTraceparent({ repoId: 123451 })),
  }, { env: {} });
  t.after(() => app.close());
  const base = await listen(app);
  const response = await fetch(`${base}/mcp/core`, {
    method: "POST", headers: { traceparent: `00-${traceId}-${parent}-01` },
  });
  const data = await response.json() as { traceparent: string; repoId: number };
  assert.equal(data.repoId, 123451);
  assert.match(data.traceparent, new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));
  assert.notEqual(data.traceparent.split("-")[2], parent);
});
