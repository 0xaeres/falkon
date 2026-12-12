import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { prisma } from "@falkon/db";
import { createAdminApp } from "./admin";
import { fakeEngineDb } from "./fakeEngineDb";
import { ThreadService } from "./threads";
import { UiProductService } from "./ui";
import { ConnectionService } from "./connections";
import { ProductEvents } from "./events";
import { memorySignals } from "@falkon/shared";

test("private beta registration, database sessions, API ownership and operator access", { skip: !process.env.FALKON_TEST_BETA_DB }, async () => {
  const env = { FALKON_BETA_PRODUCT: "beta", BETTER_AUTH_URL: "http://localhost:3000", BETTER_AUTH_SECRET: randomUUID() };
  const { db } = fakeEngineDb();
  await db.product.create({ data: { slug: "beta", name: "Beta", definition: {}, repoNames: [] } });
  await db.product.create({ data: { slug: "other", name: "Other", definition: {}, repoNames: [] } });
  const ui = new UiProductService(db, new ConnectionService(db as never));
  const signals = memorySignals();
  const threads = new ThreadService(db, ui, signals);
  const legacy = await threads.create("beta");
  const publicChat = await db.chat.create({data:{createdBy:"anonymous",visibility:"PUBLIC",productId:"beta",messages:[]}});
  const token = randomUUID();
  const app = await createAdminApp(token, env, undefined, ui, threads, undefined, undefined, new ProductEvents(ui, threads, signals));
  await app.listen(0, "127.0.0.1");
  const url = "http://127.0.0.1:" + (app.getHttpServer().address() as AddressInfo).port;
  const request = (path: string, method = "GET", cookie = "", value?: unknown, origin = env.BETTER_AUTH_URL) => fetch(url + path, {
    method, signal: AbortSignal.timeout(15000), headers: { origin, cookie, "content-type": "application/json" }, ...(value === undefined ? {} : { body: JSON.stringify(value) }),
  });
  const prefix = randomUUID();
  const credentials = (name: string) => ({ email: name + prefix + "@example.test", password: "fixture-password" });
  const signup = (name: string) => request("/api/auth/register", "POST", "", credentials(name));
  const signin = async (name: string) => {
    const res = await request("/api/auth/sign-in/email", "POST", "", credentials(name));
    assert.equal(res.status, 200);
    const cookie = res.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
    assert.ok(cookie); return cookie;
  };
  try {
    assert.equal((await request("/api/auth/sign-up/email", "POST", "", credentials("uninvited"))).status, 401);
    assert.equal((await request("/api/auth/register", "POST", "", credentials("alice"), "https://other.example")).status, 403);
    assert.equal((await request("/api/auth/register", "POST", "", { ...credentials("short"), password: "short" })).status, 400);
    assert.equal((await request("/api/auth/register", "POST", "", { ...credentials("long"), password: "x".repeat(129) })).status, 400);
    assert.equal((await signup("alice")).status, 201);
    const duplicate = await signup("alice");
    assert.equal(duplicate.status, 403);
    assert.equal((await duplicate.json() as { errorCode: string }).errorCode, "REGISTRATION_DENIED");
    assert.equal((await signup("bob")).status, 201);
    const alice = await signin("alice"), bob = await signin("bob");
    const base = "/ui/products/beta/threads";
    for (const cookie of ["", alice + "x"]) assert.equal((await request(base, "GET", cookie)).status, 401);
    const products = await (await request("/ui/products", "GET", bob)).json() as { id: string }[];
    assert.deepEqual(products.map(product => product.id), ["beta"]);
    for (const path of ["/connections", "/ui/products/other/status"]) assert.equal((await request(path, "GET", bob)).status, 404);
    assert.equal((await request(base, "POST", bob, {}, "https://other.example")).status, 403);
    const noticed = async (cookie: string) => (await (await request("/ui/beta/session", "GET", cookie)).json() as { noticeAccepted: boolean }).noticeAccepted;
    const blocked = async (cookie: string, path: string) => {
      const res = await request(path, "POST", cookie, { text: "test" });
      assert.equal(res.status, 403);
      assert.deepEqual(await res.json(), { statusCode: 403, errorCode: "NOTICE_REQUIRED", message: "Accept the beta notice first." });
    };
    assert.equal(await noticed(alice), false);
    await blocked(alice, base);
    await blocked(alice, base + "/anything/messages");
    assert.equal((await request("/ui/beta/notice", "POST", alice, { extra: 1 })).status, 400);
    assert.equal((await request("/ui/beta/notice", "POST", alice, {}, "https://other.example")).status, 403);
    assert.equal((await request("/ui/beta/notice", "POST", "", {})).status, 401);
    assert.equal((await request("/ui/beta/notice", "POST", alice, {})).status, 200);
    assert.equal((await request("/ui/beta/notice", "POST", alice, {})).status, 200);
    assert.equal(await prisma.betaNoticeAck.count({ where: { user: { email: credentials("alice").email } } }), 1);
    assert.equal(await noticed(alice), true);
    assert.equal(await noticed(bob), false);
    await blocked(bob, base);
    assert.equal((await request("/ui/beta/notice", "POST", bob, {})).status, 200);
    assert.equal(await noticed(bob), true);
    const created = await request(base, "POST", alice, {});
    assert.equal(created.status, 201);
    const id = (await created.json() as { id: string }).id;
    assert.deepEqual((await (await request(base, "GET", bob)).json()), []);
    assert.deepEqual((await (await request(base, "GET", alice)).json() as { id: string }[]).map((t: {id: string}) => t.id), [id]);
    for (const target of [id, legacy.id, publicChat.id, "missing"]) {
      for (const [suffix, method] of [["", "GET"], ["/stream","GET"], ["/stop","POST"], ["/messages","POST"], ["?force=true","DELETE"]] as const) {
        const res = await request(base + "/" + target + suffix, method, bob, method === "POST" ? {text:"test"} : undefined);
        assert.equal(res.status, 404); assert.equal((await res.json() as { message: string }).message, "Thread not found.");
      }
    }
    const events = await request("/ui/products/beta/events", "GET", bob);
    assert.equal(events.status, 200);
    const reader = events.body!.getReader();
    const chunk = new TextDecoder().decode((await reader.read()).value);
    assert.match(chunk, /event: threads\ndata: \[\]/);
    const own = await request(base, "POST", bob, {});
    const ownId = (await own.json() as { id: string }).id;
    const updated = new TextDecoder().decode((await reader.read()).value);
    const frame = updated.split("\n\n").find(value => value.startsWith("event: threads"));
    assert.ok(frame);
    assert.deepEqual(JSON.parse(frame.split("data: ")[1]!).map((t: { id: string }) => t.id), [ownId]);
    await reader.cancel();
    const operator = await prisma.user.findUniqueOrThrow({where:{email:credentials("alice").email}});
    Object.assign(env, { FALKON_BETA_OPERATOR_ID: operator.id });
    await prisma.betaNoticeAck.deleteMany({ where: { userId: operator.id } });
    assert.equal(await noticed(alice), true);
    assert.equal((await request(base, "POST", alice, {})).status, 201);
    assert.equal((await request(base + "/" + legacy.id, "GET", alice)).status, 200);
    const operatorProducts = await (await request("/ui/products", "GET", alice)).json() as { id: string }[];
    assert.deepEqual(operatorProducts.map(product => product.id), ["beta", "other"]);
    assert.equal((await request(base + "/" + id, "GET", alice)).status, 404);
    assert.equal((await fetch(url + base, {headers:{authorization:"Bearer " + token,"x-falkon-ui-mode":"legacy"}})).status, 403);
    assert.equal((await request("/api/auth/sign-out", "POST", bob, {}, "")).status, 403);
    assert.equal((await request("/api/auth/sign-out", "POST", bob, {})).status, 200);
    assert.equal((await request(base, "GET", bob)).status, 401);
    await prisma.session.updateMany({where:{userId:operator.id},data:{expiresAt:new Date(0)}});
    assert.equal((await request(base, "GET", alice)).status, 401);
    assert.equal((await signup("sweeper")).status, 201);
    assert.equal(await prisma.session.count({ where: { expiresAt: { lt: new Date() } } }), 0);
  } finally {
    await app.close();
    await prisma.user.deleteMany({where:{email:{endsWith:prefix + "@example.test"}}});
  }
});
