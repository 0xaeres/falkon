import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { betaAccess } from "./beta";

const secret = "s".repeat(32);
const origin = "http://localhost:3000";

// The token repair (PUT /connections/:id/token) has no check of its own in the UI: this gate is what refuses it.
test("beta: replacing a connection token is refused to testers and signed-out visitors, and passed for the operator", async (t) => {
  const user = (id: string) => ({ id, name: id, email: `${id}@test.invalid`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
  const session = (token: string) => ({ id: token, token, userId: token, expiresAt: new Date(Date.now() + 3_600_000), createdAt: new Date(), updatedAt: new Date(), user: user(token) });
  type Query = { where: Record<string, unknown> };
  const value = (query: Query) => {
    const [first] = Object.values(query.where);
    return String(typeof first === "object" && first !== null ? (first as { equals?: unknown }).equals : first);
  };
  const nothing = async () => ({ count: 0 }); // the sweep of expired rows at start
  const db = {
    session: { deleteMany: nothing, findFirst: async (q: Query) => session(value(q)), findUnique: async (q: Query) => session(value(q)) },
    user: { findFirst: async (q: Query) => user(value(q)), findUnique: async (q: Query) => user(value(q)) },
    betaNoticeAck: { findUnique: async () => ({ version: 1_000 }) },
    betaInvite: { deleteMany: nothing },
    verification: { deleteMany: nothing },
    $transaction: async () => [],
  };
  const beta = betaAccess(
    { FALKON_BETA_PRODUCT: "core", FALKON_BETA_OPERATOR_ID: "operator", BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: secret },
    db as never,
  )!;
  const server = createServer((req, res) => void beta(req, res, () => res.writeHead(299).end()));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const call = async (who?: string) => {
    const signature = who && createHmac("sha256", secret).update(who).digest("base64");
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/connections/conn-1/token`, {
      method: "PUT",
      headers: { origin, "content-type": "application/json", ...(who && { cookie: `better-auth.session_token=${encodeURIComponent(`${who}.${signature}`)}` }) },
      body: JSON.stringify({ token: "x" }),
    });
    return res.status;
  };
  assert.equal(await call(), 401);
  assert.equal(await call("tester"), 404);
  assert.equal(await call("operator"), 299);
});
