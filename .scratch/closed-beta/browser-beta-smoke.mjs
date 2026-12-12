// Two-user closed-beta smoke. Run through run-browser-beta-smoke.sh, which brings up the beta stack.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_CORE_MODULE).href);
const { BETA_PROJECT, BETA_COMPOSE_FILE, BETA_TEMP, BETA_ADMIN_TOKEN, BETA_UI: ui, BETA_ADMIN: admin, BETA_CONTROL: control } = process.env;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const compose = (...args) => execFileSync("docker", ["compose", "-p", BETA_PROJECT, "-f", BETA_COMPOSE_FILE, ...args], { encoding: "utf8" });
const adminFetch = (path, init = {}) => fetch(admin + path, { ...init, headers: { authorization: `Bearer ${BETA_ADMIN_TOKEN}`, "content-type": "application/json", ...init.headers } });
const play = (text) => fetch(`${control}/play`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify([{ text: `<!--answer-->\n${text}` }]) }).then((r) => { if (!r.ok) throw new Error(`control ${r.status}`); });
const results = [];
async function scenario(name, fn) {
  try { const detail = await fn(); results.push({ name, ok: true, detail }); console.log(`PASS ${name}${detail ? ` -- ${detail}` : ""}`); }
  catch (e) { results.push({ name, ok: false, detail: e.message }); console.log(`FAIL ${name} -- ${e.message}`); }
}
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

async function waitFor(fn, what, tries = 60) {
  for (let i = 0; i < tries; i += 1) { try { if (await fn()) return; } catch { /* retry */ } await sleep(1000); }
  throw new Error(`timeout: ${what}`);
}
await waitFor(async () => (await (await adminFetch("/ui/products/fixtures/search?q=fixture_marker&limit=50")).json()).files?.length >= 1, "fixtures indexed", 150);
await waitFor(async () => { const s = await (await adminFetch("/ui/products/fixtures/status")).json(); return s.scenario === "current"; }, "status current", 90);

await waitFor(async () => (await fetch(`${ui}/fixtures/status`, { redirect: "manual" })).status === 307, "signed-out UI redirect ready", 90);

// Legacy (pre-beta, operator-owned) chat, created over the admin listener.
const legacy = await (await adminFetch("/ui/products/fixtures/threads", { method: "POST", body: "{}" })).json();
await play("LEGACY_MARK legacy answer");
await (await adminFetch(`/ui/products/fixtures/threads/${legacy.id}/messages`, { method: "POST", body: JSON.stringify({ text: "legacy question" }) })).text();

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH, args: ["--no-sandbox"] });
const newCtx = async () => { const c = await browser.newContext({ baseURL: ui }); c.setDefaultNavigationTimeout(60000); return c; };
const ctx = { alice: await newCtx(), bob: await newCtx(), op: await newCtx() };
const pages = { alice: await ctx.alice.newPage(), bob: await ctx.bob.newPage(), op: await ctx.op.newPage() };
const creds = { alice: ["alice@beta.test", "alice-password-1"], bob: ["bob@beta.test", "bob-password-1"], op: ["operator@beta.test", "operator-password-1"] };
const threadIds = {};

async function formMessage(page) { return (await page.getByRole("status").first().innerText()).trim(); }
async function register(page, who) {
  await page.goto("/account");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Email").fill(creds[who]?.[0] ?? who);
  await page.getByLabel("Password").fill(creds[who]?.[1] ?? "some-password-1");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForFunction(() => document.querySelector('[role="status"]')?.textContent?.trim());
  return formMessage(page);
}
async function signIn(page, who) {
  await page.goto("/account");
  await page.getByLabel("Email").fill(creds[who][0]);
  await page.getByLabel("Password").fill(creds[who][1]);
  await Promise.all([page.waitForURL((u) => u.pathname !== "/account", { timeout: 20000 }), page.getByRole("button", { name: "Sign in" }).click()]);
}

await scenario("signed-out visit redirects to /account", async () => {
  const r = await pages.alice.goto("/fixtures/status");
  must(new URL(pages.alice.url()).pathname === "/account", `landed on ${pages.alice.url()}`);
  const api = await ctx.alice.request.get("/api/products/fixtures/threads", { maxRedirects: 0 });
  must([401, 404, 307].includes(api.status()) || !api.ok(), `signed-out threads API ${api.status()}`);
  const conn = await ctx.alice.request.get("/api/connections", { maxRedirects: 0 });
  must(!conn.ok(), `signed-out /api/connections ${conn.status()}`);
  return `page -> ${pages.alice.url()}; GET /api/products/fixtures/threads ${api.status()}; GET /api/connections ${conn.status()}`;
});

const denied = "Registration failed. Check your account details.";
await scenario("register operator first, then alice, bob (no code)", async () => {
  const out = [];
  for (const who of ["op", "alice", "bob"]) {
    const msg = await register(pages[who], who);
    must(msg === "Account created. Sign in to continue.", `${who}: ${msg}`);
    out.push(`${who}: ${msg}`);
  }
  return out.join("; ");
});
await scenario("duplicate email is denied with the generic message", async () => {
  const msg = await register(pages.alice, "alice");
  must(msg === denied, `message: ${msg}`);
  return msg;
});

// Operator bootstrap: immutable ID from the trusted shell, then recreate the API with it.
const operatorId = compose("exec", "-T", "api", "node", "apps/api/dist/betaAccount.js", "id", creds.op[0]).trim().split("\n").pop().trim();
writeFileSync(join(BETA_TEMP, "operator.json"), JSON.stringify({ services: { api: { environment: { FALKON_BETA_OPERATOR_ID: operatorId } } } }));
execFileSync("docker", ["compose", "-p", BETA_PROJECT, "-f", BETA_COMPOSE_FILE, "-f", join(BETA_TEMP, "operator.json"), "up", "-d", "--force-recreate", "--no-deps", "api"], { encoding: "utf8" });
await waitFor(async () => (await adminFetch("/ui/products/fixtures/status")).ok && (await fetch(`${control}/play`, { method: "GET" }).catch(() => null)) !== null, "api back after recreate", 90);

await scenario("sign in alice, bob", async () => {
  await signIn(pages.alice, "alice"); await signIn(pages.bob, "bob");
  return `alice -> ${pages.alice.url()}; bob -> ${pages.bob.url()}`;
});

const noticeText = "Beta notice. During this beta, the messages you send and the answers Falkon gives are recorded and kept for 30 days so the Falkon team can review and improve answer quality. Only authorised beta reviewers can read them. Do not enter passwords, keys or other secrets, or anything you are not allowed to share. By continuing you agree to this.";
for (const who of ["alice", "bob"]) {
  await scenario(`${who}: notice shows before the first chat, blocks sending until Accept`, async () => {
    const p = pages[who];
    await p.goto("/fixtures/chat");
    const accept = p.getByRole("button", { name: "Accept" });
    await accept.waitFor({ timeout: 30000 });
    must((await p.getByRole("dialog").innerText()).includes(noticeText), "notice text differs");
    const blocked = await ctx[who].request.post("/api/products/fixtures/threads", { headers: { origin: ui, "content-type": "application/json" }, data: {}, maxRedirects: 0 });
    const msg = await blocked.text();
    must(blocked.status() === 403 && msg.includes("Accept the beta notice first."), `create before Accept: ${blocked.status()} ${msg}`);
    must(await p.getByRole("button", { name: "Send question" }).count() === 0 || !(await p.getByRole("button", { name: "Send question" }).isEnabled()), "Send enabled behind notice");
    await accept.click();
    await accept.waitFor({ state: "detached", timeout: 15000 });
    await p.reload();
    await p.getByRole("textbox", { name: "Ask about Fixtures" }).waitFor({ timeout: 30000 });
    must(await p.getByRole("button", { name: "Accept" }).count() === 0, "notice shown again after Accept");
    return `create before Accept -> ${blocked.status()} ${msg}; notice gone after Accept and reload`;
  });
}

for (const who of ["alice", "bob"]) {
  await scenario(`${who}: shared Product status page and search`, async () => {
    const p = pages[who];
    await p.goto("/fixtures/status");
    must(new URL(p.url()).pathname === "/fixtures/status", `status url ${p.url()}`);
    await p.getByText("Fixtures").first().waitFor({ timeout: 20000 });
    await p.goto("/fixtures/search");
    await p.getByLabel("Search query").fill("fixture_marker");
    await p.getByLabel("Search query").press("Enter");
    const hit = await p.getByText(/matches? in \d+ files?/).first().innerText({ timeout: 20000 });
    return `search: ${hit}`;
  });
}

async function chat(who, mark) {
  const p = pages[who];
  const ids = new Set();
  p.on("request", (r) => { const m = r.url().match(/\/threads\/([a-zA-Z0-9-]+)\/messages$/); if (m && r.method() === "POST") ids.add(m[1]); });
  await play(`${mark} fixture response`);
  await p.goto("/fixtures/chat");
  await p.waitForFunction(() => { const e = document.querySelector('textarea[aria-label="Ask about Fixtures"]'); return Boolean(e && !e.disabled); }, null, { timeout: 30000 });
  await p.getByRole("textbox", { name: "Ask about Fixtures" }).fill(`question from ${who}`);
  await p.getByRole("button", { name: "Send question" }).click();
  await p.getByText(`${mark} fixture response`).first().waitFor({ timeout: 30000 });
  await waitFor(async () => ids.size > 0, "thread id seen", 10);
  return [...ids][0];
}
const threadLinks = (p) => p.locator('a[href^="/fixtures/chat/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href").split("/").pop()));

for (const [who, other] of [["alice", "bob"], ["bob", "alice"]]) {
  await scenario(`${who}: creates chat via UI, sends message, sees own thread`, async () => {
    threadIds[who] = await chat(who, `${who.toUpperCase()}_MARK`);
    await pages[who].goto("/fixtures/chat");
    await waitFor(async () => (await threadLinks(pages[who])).includes(threadIds[who]), "own thread listed", 20);
    return `thread ${threadIds[who]}; rail threads: ${(await threadLinks(pages[who])).join(",")}`;
  });
}
await scenario("each sees own thread listed and not the other's", async () => {
  const out = [];
  for (const [who, other] of [["alice", "bob"], ["bob", "alice"]]) {
    await pages[who].goto("/fixtures/chat");
    await waitFor(async () => (await threadLinks(pages[who])).length > 0, "rail loaded", 20);
    const links = await threadLinks(pages[who]);
    must(links.includes(threadIds[who]), `${who} missing own`);
    must(!links.includes(threadIds[other]), `${who} sees ${other}'s thread`);
    const api = await (await ctx[who].request.get("/api/products/fixtures/threads")).json();
    const apiIds = (Array.isArray(api) ? api : api.threads ?? []).map((t) => t.id);
    must(apiIds.includes(threadIds[who]) && !apiIds.includes(threadIds[other]), `${who} API list ${JSON.stringify(apiIds)}`);
    out.push(`${who} rail=[${links}] api=[${apiIds}]`);
  }
  return out.join("; ");
});

const connBody = { provider: "github", method: "token", host: "https://127.0.0.1:1", token: "x" };
const connProbe = async (req) => { const r = await req.post("/api/connections", { headers: { origin: ui, "content-type": "application/json" }, data: connBody, maxRedirects: 0 }); return `${r.status()} ${(await r.text()).slice(0, 150)}`; };
const randomId = "00000000-0000-4000-8000-000000000abc";
const probe = async (req, method, path, data) => {
  const r = await req.fetch(path, { method, headers: { origin: ui, "content-type": "application/json" }, data, maxRedirects: 0 });
  return `${r.status()} ${(await r.text()).slice(0, 200)}`;
};
await scenario("bob cannot read, write, stream, stop or delete alice's thread; same as random id", async () => {
  const a = threadIds.alice, base = "/api/products/fixtures/threads/";
  const cases = [["GET", "", undefined], ["GET", "/stream", undefined], ["POST", "/messages", { text: "intruder" }], ["POST", "/stop", {}], ["DELETE", "", undefined]];
  const out = [];
  for (const [m, suffix, data] of cases) {
    const real = await probe(ctx.bob.request, m, base + a + suffix, data);
    const fake = await probe(ctx.bob.request, m, base + randomId + suffix, data);
    out.push(`${m} ${suffix || "/"}: alice=[${real}] random=[${fake}]`);
    must(real === fake, `existence leak on ${m} ${suffix}: alice=[${real}] random=[${fake}]`);
    must(!real.startsWith("2"), `${m} ${suffix} succeeded: ${real}`);
  }
  // alice's thread survives: still readable by alice, and no intruder message.
  const mine = await (await ctx.alice.request.get(base + a)).text();
  must(!mine.includes("intruder"), "intruder message landed in alice's thread");
  return out.join(" | ");
});
await scenario("bob direct-navigates alice's thread URL: same page as random id", async () => {
  const p = pages.bob;
  const snap = async (id) => { const r = await p.goto(`/fixtures/chat/${id}`); await sleep(2500); return `${r.status()} ${(await p.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 300)}`; };
  const real = await snap(threadIds.alice);
  const fake = await snap(randomId);
  const norm = (s) => s.replaceAll(threadIds.alice, "ID").replaceAll(randomId, "ID");
  must(!(await p.locator("body").innerText()).includes("ALICE_MARK"), "alice content visible");
  must(norm(real) === norm(fake), `page differs: alice=[${real}] random=[${fake}]`);
  return `alice=[${real}] random=[${fake}]`;
});
await scenario("bob cannot reach connections or another Product", async () => {
  const out = [];
  for (const path of ["/fixtures/connect", "/fixtures/settings", "/setup", "/other/status", "/other/chat"]) {
    const r = await ctx.bob.request.get(path, { maxRedirects: 0 });
    out.push(`GET ${path} ${r.status()}`);
    must(r.status() === 404, `${path} -> ${r.status()}`);
  }
  for (const path of ["/api/repositories?connection=c1", "/api/products/other", "/api/products/other/status", "/api/products/other/threads", "/api/products/fixtures/sync", "/api/products/fixtures/agent-tools"]) {
    const r = await ctx.bob.request.get(path, { maxRedirects: 0 });
    out.push(`GET ${path} ${r.status()}`);
    must(!r.ok(), `${path} -> ${r.status()}`);
  }
  const post = await connProbe(ctx.bob.request);
  out.push(`POST /api/connections (valid body) ${post}`);
  must(post.startsWith("404 "), `POST /api/connections -> ${post}`);
  const list = await (await ctx.bob.request.get("/api/products")).json();
  const slugs = (Array.isArray(list) ? list : []).map((x) => x.id ?? x.slug);
  must(slugs.length === 1 && slugs[0] === "fixtures", `products list ${JSON.stringify(slugs)}`);
  return `${out.join("; ")}; GET /api/products -> [${slugs}]`;
});

await scenario("operator: legacy chats and Product management", async () => {
  await signIn(pages.op, "op");
  const p = pages.op;
  await p.goto("/fixtures/chat");
  await waitFor(async () => (await threadLinks(p)).length > 0, "operator rail", 20);
  must(await p.getByRole("button", { name: "Accept" }).count() === 0, "operator sees the notice");
  const links = await threadLinks(p);
  must(links.includes(legacy.id), `legacy ${legacy.id} not listed: [${links}]`);
  must(!links.includes(threadIds.alice) && !links.includes(threadIds.bob), "operator list shows tester chats");
  await p.goto(`/fixtures/chat/${legacy.id}`);
  await p.getByText("LEGACY_MARK").first().waitFor({ timeout: 20000 });
  const out = [`rail=[${links}]`, "legacy thread opens"];
  for (const path of ["/fixtures/connect", "/fixtures/settings"]) {
    const r = await p.goto(path); must(r.status() === 200, `${path} ${r.status()}`); out.push(`${path} ${r.status()}`);
  }
  const r = await ctx.op.request.get("/api/products"); must(r.ok(), `/api/products ${r.status()}`); out.push(`GET /api/products ${r.status()}`);
  const post = await connProbe(ctx.op.request);
  must(!post.startsWith("404 ") && !post.startsWith("401 ") && !post.startsWith("403 "), `operator POST /api/connections denied: ${post}`);
  out.push(`POST /api/connections (valid body, unreachable host) ${post}`);
  return out.join("; ");
});

// A signed-in verdict can sit in the UI proxy cache (15 s) after the session dies elsewhere; the workspace layout then
// meets a 401 from the engine and must redirect to /account instead of rendering or logging an error.
const logSince = new Date().toISOString();
await scenario("session killed behind the proxy cache: workspace page redirects to /account", async () => {
  const login = await fetch(`${ui}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: ui }, body: JSON.stringify({ email: creds.bob[0], password: creds.bob[1] }) });
  must(login.ok, `sign-in ${login.status}`);
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const warm = await fetch(`${ui}/fixtures/status`, { headers: { cookie }, redirect: "manual" });
  must(warm.status === 200, `warm page ${warm.status}`);
  const out = await fetch(`${admin}/api/auth/sign-out`, { method: "POST", headers: { "content-type": "application/json", origin: ui, cookie }, body: "{}" });
  must(out.ok, `engine sign-out ${out.status}`);
  const seen = [];
  for (const path of ["/fixtures/status", "/"]) {
    const res = await fetch(ui + path, { headers: { cookie }, redirect: "manual" });
    const html = await res.text();
    const redirected = (res.status === 307 && new URL(res.headers.get("location"), ui).pathname === "/account") || html.includes("NEXT_REDIRECT;replace;/account");
    must(redirected, `${path} with a dead session behind a cached verdict: ${res.status} ${html.slice(0, 200)}`);
    seen.push(`${path} ${res.status}`);
  }
  return `warm ${warm.status}; after engine sign-out: ${seen.join(", ")}`;
});

let oldCookie;
await scenario("sign out kills the session; reload redirects to /account", async () => {
  const p = pages.alice;
  await p.goto("/fixtures/status");
  oldCookie = (await ctx.alice.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  await Promise.all([p.waitForURL("**/account", { timeout: 20000 }), p.getByRole("button", { name: "Sign out" }).click()]);
  await p.goto("/fixtures/status");
  must(new URL(p.url()).pathname === "/account", `after reload ${p.url()}`);
  const api = await ctx.alice.request.get("/api/products/fixtures/threads", { maxRedirects: 0 });
  must(!api.ok(), `threads API after sign-out ${api.status()}`);
  // Replay the dead cookie straight at the engine session check via the UI.
  const replay = await fetch(`${ui}/api/products/fixtures/threads`, { headers: { cookie: oldCookie } });
  const replayPage = await fetch(`${ui}/fixtures/status`, { headers: { cookie: oldCookie }, redirect: "manual" });
  must(!replay.ok, `old cookie replay threads API ${replay.status}`);
  must(replayPage.status === 307 && new URL(replayPage.headers.get("location"), ui).pathname === "/account", `old cookie replay page ${replayPage.status} ${replayPage.headers.get("location")}`);
  return `reload -> ${p.url()}; API ${api.status()}; old-cookie replay: threads API ${replay.status}, status page ${replayPage.status} (immediately after sign-out)`;
});
await scenario("UI log has no 'Sign in required.' after sign-out", async () => {
  await sleep(2000);
  const tail = compose("logs", "--no-color", "--since", logSince, "ui");
  must(!/Sign in required\.|SignInRequired/.test(tail), `UI log: ${tail.split("\n").filter((l) => /Sign in required\.|SignInRequired/.test(l)).join(" | ")}`);
  return `${tail.length} chars of UI log since ${logSince}, no match`;
});
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\nSUMMARY ${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
