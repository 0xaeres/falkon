// S104 (D230): the per-Product agent tools setting route and the status line that says why the tier is off.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { createAdminApp } from "./admin";
import { ConnectionService } from "./connections";
import { fakeEngineDb } from "./fakeEngineDb";
import { ThreadService } from "./threads";
import { UiProductService } from "./ui";

const TOKEN = "t".repeat(40);
const engine = fakeEngineDb();
let tier = { operator: true, model: true };
let loads = 0;
let clock = 0;
let admin: INestApplication;
let base: string;
before(async () => {
  await engine.product.create({ data: { slug: "alpha", name: "alpha", definition: { include: [] }, repoNames: [] } });
  const ui = new UiProductService(engine.db, new ConnectionService(engine.db as never), () => clock, undefined, undefined, undefined, undefined, async () => (loads++, tier));
  admin = await createAdminApp(TOKEN, {}, new ConnectionService(engine.db as never), ui, new ThreadService(engine.db, ui));
  await admin.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(admin.getHttpServer().address() as AddressInfo).port}`;
});
after(() => admin.close());

async function call(method: string, p: string, body?: unknown) {
  const res = await fetch(`${base}${p}`, { method, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : undefined };
}
const column = () => engine.product.rows.find((r) => r.slug === "alpha")!.agentTools;

test("status carries the setting: following by default, with the operator flag and model", async () => {
  const r = await call("GET", "/ui/products/alpha/status");
  assert.deepEqual(r.json.agentTools, { off: false, operator: true, model: true });
});

test("PATCH false stores the column and answers the status; null clears it", async () => {
  const off = await call("PATCH", "/ui/products/alpha/agent-tools", { agentTools: false });
  assert.equal(off.status, 200);
  assert.equal(column(), false);
  assert.deepEqual(off.json.agentTools, { off: true, operator: true, model: true });
  const cleared = await call("PATCH", "/ui/products/alpha/agent-tools", { agentTools: null });
  assert.equal(column(), null);
  assert.equal(cleared.json.agentTools.off, false);
});

test("an unknown Product is 404; a wrong body is 400 and changes nothing", async () => {
  assert.equal((await call("PATCH", "/ui/products/nope/agent-tools", { agentTools: false })).status, 404);
  for (const bad of [{ agentTools: true }, { agentTools: "false" }, {}, { agentTools: false, extra: 1 }]) {
    assert.equal((await call("PATCH", "/ui/products/alpha/agent-tools", bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal(column(), null);
});

test("operator flag off: the toggle is stored and shown as off at the operator level", async () => {
  tier = { operator: false, model: true };
  clock += 31_000;
  const r = await call("PATCH", "/ui/products/alpha/agent-tools", { agentTools: false });
  assert.equal(r.status, 200);
  assert.equal(column(), false);
  assert.deepEqual(r.json.agentTools, { off: true, operator: false, model: true });
});

test("the operator flag and model are read through the 30 s cache, not per request", async () => {
  const before = loads;
  for (let i = 0; i < 3; i++) await call("GET", "/ui/products/alpha/status");
  assert.equal(loads, before);
  clock += 31_000;
  await call("GET", "/ui/products/alpha/status");
  assert.equal(loads, before + 1);
});

test("a stale page: a PATCH after the Product was deleted is a plain 404", async () => {
  await engine.product.create({ data: { slug: "gone", name: "gone", definition: { include: [] }, repoNames: [] } });
  await engine.product.deleteMany({ where: { slug: "gone" } });
  const r = await call("PATCH", "/ui/products/gone/agent-tools", { agentTools: false });
  assert.deepEqual([r.status, r.json.errorCode], [404, "NOT_FOUND"]);
});
