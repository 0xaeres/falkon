import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test, before, after } from "node:test";

const seen: { url?: string; method?: string; body: string }[] = [];
const engine = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  seen.push({ url: req.url, method: req.method, body });
  res.writeHead(200, { "content-type": "application/json" }).end("{}");
});
before(() => new Promise<void>((resolve) => engine.listen(0, "127.0.0.1", resolve)));
after(() => engine.close());

const route = await import("../src/app/api/products/[productId]/agent-tools/route");
const patch = (body: unknown) =>
  route.PATCH(
    new Request("http://localhost/api/products/alpha/agent-tools", { method: "PATCH", body: JSON.stringify(body) }),
    { params: Promise.resolve({ productId: "alpha" }) },
  );

test("agent-tools PATCH forwards false and null to the engine route; anything else never reaches it", async () => {
  process.env.ENGINE_URL = `http://127.0.0.1:${(engine.address() as AddressInfo).port}`;
  process.env.ENGINE_ADMIN_TOKEN = "admin-token-for-test";
  for (const agentTools of [false, null]) {
    assert.equal((await patch({ agentTools })).status, 200);
    const last = seen.at(-1)!;
    assert.deepEqual([last.url, last.method, JSON.parse(last.body)], ["/ui/products/alpha/agent-tools", "PATCH", { agentTools }]);
  }
  const count = seen.length;
  assert.equal((await patch({ agentTools: true })).status, 400);
  assert.equal(seen.length, count);
});
