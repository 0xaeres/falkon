// Guided setup: the choices and the token, through the same calls the page's buttons make.
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { productIdSchema, setupRequestSchema, type EditRequest, type SetupRequest } from "@falkon/contracts";
import { createSetup, handOff, listRepositories, REPOSITORY_LIMIT, tokenPage, type HandOff, type Ports, type Setup } from "../src/features/setup/lib/setup";
import { api, ApiError } from "../src/lib/api/client";
import { ReviewStep } from "../src/features/setup/components/review-step";
import { ConnectStep } from "../src/features/setup/components/connect-step";
import RepositoryPicker from "../src/features/setup/repository-picker";
import { slug } from "../src/features/setup/lib/wizard-content";
import { repositories, seedProducts } from "./mock-fixtures";

const picked = repositories.slice(0, 2);
const tick = () => new Promise((ok) => setImmediate(ok));

function start(fail: { connect?: unknown; create?: unknown } = {}, edit?: (typeof seedProducts)[number], connect?: Ports["connect"]) {
  const sent: { connect: unknown[]; create: SetupRequest[]; edit: [string, EditRequest][]; went: HandOff[] } = { connect: [], create: [], edit: [], went: [] };
  const ports: Ports = {
    connect: connect ?? (async (input) => {
      sent.connect.push(input);
      await tick();
      if (fail.connect) throw fail.connect;
      return { id: "c1", host: new URL(input.host).host, provider: input.provider };
    }),
    create: async (input) => {
      sent.create.push(input);
      await tick();
      if (fail.create) throw fail.create;
    },
    edit: async (id, input) => {
      sent.edit.push([id, input]);
      await tick();
      if (fail.create) throw fail.create;
    },
    saved: async () => {},
    open: (to) => void sent.went.push(to),
  };
  return { setup: createSetup(edit, ports), sent };
}
const send = (setup: Setup) => setup.submit([], repositories);
const choose = (setup: Setup) => setup.choose({ [picked[0].id]: "develop", [picked[1].id]: "main" }, picked);
const branches = (setup: Setup) => Object.fromEntries(setup.get().chosen.map((repo) => [repo.id, repo.branch]));
async function toReview(setup: Setup) {
  setup.change({ token: "ghp_secret" });
  await send(setup);
  setup.change({ name: "Payments Platform" });
  await send(setup);
  choose(setup);
  await send(setup);
}

test("spaces around the token are trimmed, and it is forgotten once the host accepts it", async () => {
  const { setup, sent } = start();
  setup.change({ token: "  ghp_secret \n" });
  await send(setup);
  assert.deepEqual(sent.connect, [{ provider: "github", host: "https://github.com", method: "token", token: "ghp_secret" }]);
  assert.equal(setup.get().token, "");
  assert.equal(setup.get().step, 1);
});

test("an empty token is not sent, and one of 201 characters is stopped with the reason", async () => {
  const { setup, sent } = start();
  await send(setup);
  setup.change({ token: "   " });
  await send(setup);
  setup.change({ token: "a".repeat(201) });
  await send(setup);
  assert.equal(sent.connect.length, 0);
  assert.equal(setup.get().failure?.field, "token");
  assert.match(setup.get().failure!.message, /201 characters.*200/);
  setup.change({ token: ` ${"a".repeat(200)} ` });
  await send(setup);
  assert.equal(sent.connect.length, 1);
});

test("a refused token is a token error that keeps what was typed; one character is sent and explained", async () => {
  const { setup, sent } = start({ connect: new ApiError("The code host rejected this token.", 422) });
  setup.change({ token: "x" });
  await send(setup);
  assert.equal(sent.connect.length, 1);
  assert.equal(setup.get().step, 0);
  assert.equal(setup.get().token, "x");
  assert.equal(setup.get().failure?.field, "token");
  assert.match(setup.get().failure!.message, /refused this token.*try again/i);
});

test("an unreachable host is a host error; Falkon itself being down is not blamed on host or token", async () => {
  const unreachable = start({ connect: new ApiError("The code host could not be reached.", 502) });
  unreachable.setup.change({ provider: "github-enterprise", enterpriseHost: "https://github.acme.test", token: "t" });
  await send(unreachable.setup);
  assert.equal(unreachable.setup.get().failure?.field, "host");
  assert.match(unreachable.setup.get().failure!.message, /github\.acme\.test/);
  assert.equal(unreachable.setup.get().enterpriseHost, "https://github.acme.test");
  for (const error of [new ApiError("Falkon is unavailable. Try again.", 502), new TypeError("Failed to fetch")]) {
    const down = start({ connect: error });
    down.setup.change({ token: "t" });
    await send(down.setup);
    assert.equal(down.setup.get().failure?.field, "form");
  }
});

test("a server address that is not https is stopped before the token is sent", async () => {
  const { setup, sent } = start();
  for (const host of ["", "github.acme.test", "http://github.acme.test", "https://me:pw@github.acme.test"]) {
    setup.change({ provider: "github-enterprise", enterpriseHost: host, token: "t" });
    await send(setup);
    assert.equal(setup.get().failure?.field, "host", host);
  }
  assert.equal(sent.connect.length, 0);
});

test("the token page is linked only where its address is certain", () => {
  assert.equal(tokenPage("github", ""), "https://github.com/settings/tokens");
  assert.equal(tokenPage("github-enterprise", "https://github.acme.test/some/path"), "https://github.acme.test/settings/tokens");
  for (const host of ["", "github.acme.test", "http://github.acme.test", "https://me@github.acme.test"])
    assert.equal(tokenPage("github-enterprise", host), null, host);
});

test("going back keeps every choice, and step one then continues without another token", async () => {
  const { setup, sent } = start();
  await toReview(setup);
  setup.back();
  setup.back();
  setup.back();
  assert.equal(setup.get().step, 0);
  assert.equal(setup.get().connection?.host, "github.com");
  assert.equal(setup.get().replacing, false);
  await send(setup);
  assert.equal(sent.connect.length, 1);
  assert.equal(setup.get().name, "Payments Platform");
  assert.deepEqual(branches(setup), { [picked[0].id]: "develop", [picked[1].id]: "main" });
});

test("changing code host and back keeps the server address that was typed", () => {
  const { setup } = start();
  setup.change({ provider: "github-enterprise", enterpriseHost: "https://github.acme.test" });
  setup.change({ provider: "github" });
  setup.change({ provider: "github-enterprise" });
  assert.equal(setup.get().enterpriseHost, "https://github.acme.test");
});

test("after create, Ask of the new Product opens; two quick submits start one Product", async () => {
  const { setup, sent } = start();
  await toReview(setup);
  await Promise.all([send(setup), send(setup)]);
  await send(setup); // still on screen while the next page loads
  assert.equal(sent.create.length, 1);
  assert.deepEqual(sent.create[0], {
    id: "payments-platform", name: "Payments Platform", provider: "github", host: "github.com", connectionId: "c1",
    repositories: [{ id: picked[0].id, branch: "develop" }, { id: picked[1].id, branch: "main" }],
  });
  assert.deepEqual(sent.went, [{ href: "/payments-platform/chat", message: "" }]);
  assert.equal(setup.get().busy, true);
});

test("a lost answer to Start reading is not called a failure; a refusal is", async () => {
  const said = async (error: Error) => {
    const { setup } = start({ create: error });
    await toReview(setup);
    await send(setup);
    return setup.get().failure?.message ?? "";
  };
  for (const lost of [new TypeError("Failed to fetch"), new ApiError("Falkon is unavailable. Try again.", 502)]) assert.match(await said(lost), /couldn’t confirm that it started reading/);
  assert.match(await said(new ApiError("No.", 403)), /couldn’t start reading/);
});

test("two quick submits check the token once", async () => {
  const { setup, sent } = start();
  setup.change({ token: "t" });
  await Promise.all([send(setup), send(setup)]);
  assert.equal(sent.connect.length, 1);
});

test("an edit starts at the repositories, never goes further back, and hands off to Ask", async () => {
  const product = { ...seedProducts[0], connectionId: "c9" };
  const { setup, sent } = start({}, product);
  assert.equal(setup.get().step, 2);
  setup.back();
  assert.equal(setup.get().step, 2);
  await setup.submit([product], repositories);
  await setup.submit([product], repositories);
  await setup.submit([product], repositories);
  assert.equal(sent.edit.length, 1);
  assert.equal(sent.edit[0][0], product.id);
  assert.equal(sent.connect.length + sent.create.length, 0);
  assert.deepEqual(sent.went, [{ href: `/${product.id}/chat`, message: "Saved. Falkon is reading the repositories again." }]);
});

test("a taken name stops at the name step, whether the list or the engine says so", async () => {
  const listed = start();
  listed.setup.change({ token: "t" });
  await send(listed.setup);
  listed.setup.change({ name: seedProducts[0].name });
  await listed.setup.submit(seedProducts, repositories);
  assert.equal(listed.setup.get().step, 1);
  assert.equal(listed.setup.get().failure?.field, "name");

  const refused = start({ create: new ApiError("A Product with this slug exists.", 409) });
  await toReview(refused.setup);
  await send(refused.setup);
  assert.equal(refused.setup.get().step, 1);
  assert.equal(refused.setup.get().failure?.field, "name");
  assert.equal(refused.setup.get().chosen.length, 2);
});

test("a branch another Product already tracks is explained at the repositories", async () => {
  const message = 'acme/checkout-web is already tracked on branch "main" by another Product on this connection; Falkon tracks one branch per repository.';
  const { setup } = start({ create: new ApiError(message, 409) });
  await toReview(setup);
  await send(setup);
  assert.equal(setup.get().step, 2);
  assert.equal(setup.get().failure?.field, "repositories");
  assert.ok(setup.get().failure!.message.startsWith(message));
  assert.equal(setup.get().busy, false);
});

const enterprise = (host: string) => ({ provider: "github-enterprise" as const, enterpriseHost: host });

test("the real check posts the token once, in the body, and nowhere else", async () => {
  const calls: [string, RequestInit][] = [];
  const written: string[] = [];
  const realFetch = globalThis.fetch;
  const store = { setItem: (...args: string[]) => void written.push(...args), getItem: () => null, removeItem: () => {} };
  Object.assign(globalThis, { localStorage: store, sessionStorage: store });
  const { log, error, warn } = console;
  console.log = console.error = console.warn = (...args: unknown[]) => void written.push(String(args));
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push([url, init]);
    return Response.json({ id: "c1", host: "github.com", provider: "github" });
  }) as typeof fetch;
  try {
    const { setup } = start({}, undefined, api.connect);
    setup.change({ token: " ghp_secret " });
    await send(setup);
    written.push(JSON.stringify(setup.get()));
  } finally {
    globalThis.fetch = realFetch;
    Object.assign(console, { log, error, warn });
  }
  assert.equal(calls.length, 1);
  const [url, { method, body, headers }] = calls[0];
  assert.deepEqual([method, url, headers], ["POST", "/api/connections", { "Content-Type": "application/json" }]);
  assert.deepEqual(JSON.parse(String(body)), { provider: "github", host: "https://github.com", method: "token", token: "ghp_secret" });
  assert.doesNotMatch(written.join("\n"), /ghp_secret/);
});

test("a failure that echoes the token is not repeated", async () => {
  const { setup } = start({ connect: new Error("ghp_secret echoed by a proxy") });
  setup.change({ token: "ghp_secret" });
  await send(setup);
  assert.doesNotMatch(setup.get().failure!.message, /ghp_secret/);
});

test("a token typed for one host is never sent to another", async () => {
  for (const [from, to] of [
    [enterprise("https://a.acme.test"), enterprise("https://b.acme.test")],
    [enterprise("https://a.acme.test"), enterprise("https://a.acme.test:8443")],
    [enterprise("https://a.acme.test"), enterprise("http://a.acme.test")],
  ]) {
    const { setup, sent } = start();
    setup.change(from);
    setup.change({ token: "ghp_secret" });
    setup.change({ enterpriseHost: to.enterpriseHost });
    await send(setup);
    assert.equal(sent.connect.length, 0, to.enterpriseHost);
    if (to.enterpriseHost.startsWith("https:")) {
      assert.equal(setup.get().token, "");
      assert.equal(setup.get().cleared, true);
    }
  }
  const { setup } = start();
  setup.change({ token: "ghp_secret" });
  setup.change({ provider: "github-enterprise" });
  assert.equal(setup.get().token, "");
  assert.equal(setup.get().cleared, true);
});

test("another path on the same server, or a token pasted before the address, keeps the token", async () => {
  const same = start();
  same.setup.change(enterprise("https://a.acme.test"));
  same.setup.change({ token: "t" });
  same.setup.change({ enterpriseHost: "https://a.acme.test/" });
  await send(same.setup);
  assert.equal(same.sent.connect.length, 1);
  const before = start();
  before.setup.change({ provider: "github-enterprise" });
  before.setup.change({ token: "t" });
  before.setup.change({ enterpriseHost: "https://a.acme.test" });
  await send(before.setup);
  assert.equal(before.sent.connect.length, 1);
});

test("the host and token cannot change while they are being checked", async () => {
  const { setup } = start({ connect: new ApiError("x", 500) });
  setup.change({ token: "t" });
  const checking = send(setup);
  setup.change(enterprise("https://b.acme.test"));
  setup.change({ token: "other" });
  assert.deepEqual([setup.get().provider, setup.get().enterpriseHost, setup.get().token], ["github", "", "t"]);
  await checking;
});

test("leaving drops the token, the connection, the name and the choices, also with a check in flight", async () => {
  const { setup, sent } = start();
  await toReview(setup);
  setup.reset();
  const empty = start().setup.get();
  assert.deepEqual(setup.get(), empty);
  setup.change({ token: "t" });
  const checking = send(setup);
  setup.reset();
  await checking;
  assert.deepEqual(setup.get(), empty);
  await toReview(setup);
  const saving = send(setup);
  setup.reset();
  await saving;
  assert.deepEqual(setup.get(), empty);
  assert.equal(sent.create.length, 1);
  assert.deepEqual(sent.went, [], "a page that was left does not pull the person back");
});

test("the live list wins for facts; a repository it no longer has stays, marked", () => {
  const stored = picked.map((repo) => ({ ...repo, private: false, language: "Old" }));
  const list = listRepositories([{ ...picked[0], private: true, language: "New" }], stored, []);
  assert.deepEqual(list.map((repo) => [repo.id, repo.gone ?? false, repo.language]), [
    [picked[1].id, true, "Old"],
    [picked[0].id, false, "New"],
  ]);
  const html = renderToStaticMarkup(<RepositoryPicker connectionId="c1" repositories={list} selected={{ [picked[1].id]: "main" }} onChange={nothing} />);
  assert.match(html, /1 repository visible to this token/);
  assert.match(html, /No longer visible to this token/);
});

test("a choice the list no longer has stays chosen, is said on Review, and sends the person back", async () => {
  const { setup, sent } = start();
  await toReview(setup);
  const html = renderToStaticMarkup(<ReviewStep edit={false} host="github.com" name="P" id="p" chosen={setup.get().chosen} missing={new Set([picked[1].id])} onStep={nothing} />);
  assert.match(html, /No longer visible to this token/);
  assert.ok(html.includes(`${picked[1].organization}/${picked[1].name}`) || html.includes(`${picked[1].organization}/<!-- -->${picked[1].name}`));
  await setup.submit([], [picked[0]]);
  assert.equal(sent.create.length, 0);
  assert.equal(setup.get().step, 2);
  assert.equal(setup.get().failure?.field, "repositories");
  assert.equal(setup.get().chosen.length, 2);
});

test("at most as many repositories as the engine accepts", async () => {
  const request = (length: number) => ({ name: "P", repositories: Array.from({ length }, (_, i) => ({ id: `r${i}`, branch: "main" })) });
  const schema = setupRequestSchema.pick({ name: true, repositories: true });
  assert.equal(schema.safeParse(request(REPOSITORY_LIMIT)).success, true);
  assert.equal(schema.safeParse(request(REPOSITORY_LIMIT + 1)).success, false);
  const { setup } = start();
  setup.change({ token: "t" });
  await send(setup);
  setup.change({ name: "P" });
  await send(setup);
  const many = Array.from({ length: 101 }, (_, i) => ({ ...picked[0], id: `r${i}` }));
  setup.choose(Object.fromEntries(many.map((repo) => [repo.id, "main"])), many);
  await setup.submit([], many);
  assert.equal(setup.get().step, 2);
  assert.equal(setup.get().failure?.field, "repositories");
});

test("the hand-off is Ask of the Product, with a word only after an edit", () => {
  assert.deepEqual(handOff("p", false), { href: "/p/chat", message: "" });
  assert.deepEqual(handOff("p", true), { href: "/p/chat", message: "Saved. Falkon is reading the repositories again." });
});

const nothing = () => {};
const connect = (props: Partial<Parameters<typeof ConnectStep>[0]> = {}) =>
  renderToStaticMarkup(
    <ConnectStep provider="github" enterpriseHost="" token="" failure={null} connection={null} replacing={false} cleared={false} busy={false} onChange={nothing} onAddress={nothing} {...props} />,
  );

test("the token field is a password that is not filled in, and its error sits beside it and is read out", () => {
  const html = connect({ failure: { field: "token", message: "Refused." } });
  const input = /<input[^>]*id="token"[^>]*>/.exec(html)![0];
  assert.match(input, /type="password"/);
  assert.match(input, /autoComplete="off"/i);
  assert.match(input, /aria-invalid="true"/);
  assert.match(input, /aria-describedby="[^"]*token-error/);
  assert.match(html, /id="token-error"[^>]*role="alert"|role="alert"[^>]*id="token-error"/);
  assert.match(html, /200 characters/);
  assert.match(html, /href="https:\/\/github\.com\/settings\/tokens"/);
  assert.match(html, /<details[^>]*>[\s\S]*How to create a token[\s\S]*Contents: Read-only/);
  assert.doesNotMatch(html, /<details[^>]*\sopen/);
  assert.doesNotMatch(connect({ token: "ghp_secret" }), /ghp_secret/);
  assert.match(connect({ cleared: true }), /cleared because the address changed/);
});

test("once connected, step one says so and offers another token instead of an empty form", () => {
  const html = connect({ connection: { id: "c1", host: "github.com", provider: "github" } });
  assert.match(html, /Connected to github\.com/);
  assert.match(html, /Use another token/);
  assert.doesNotMatch(html, /id="token"/);
});

test("an empty repository list says why and what to do", () => {
  const html = renderToStaticMarkup(<RepositoryPicker connectionId="c1" repositories={[]} selected={{}} onChange={nothing} />);
  assert.match(html, /can’t see any repositor/);
  assert.match(html, /organization/);
});

test("a name of any allowed length gives an id the engine accepts", () => {
  assert.equal(productIdSchema.safeParse(slug("a".repeat(80))).success, true);
});
