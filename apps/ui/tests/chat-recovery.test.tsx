// Chat transport recovery through the real Next proxy route handlers over HTTP, in front of an engine that runs the
// real LiveAnswers and webAdapter with a scripted model: no duplicate turn, a visible and recoverable stall,
// bounded slow readers, and recovery after an api restart.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test, before, after, beforeEach } from "node:test";
import { Chat } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import { LiveAnswers } from "../../api/src/liveAnswers";
import { sendWebResponse, toWebRequest } from "../../api/src/webAdapter";

// The route handlers import server-only modules; outside Next's react-server condition that guard throws, so stub it.
const require = createRequire(import.meta.url);
const guard = require.resolve("server-only");
require.cache[guard] = { id: guard, filename: guard, loaded: true, exports: {} } as never;

const answer = {
  kind: "grounded",
  generation: "g-abc123",
  paragraphs: [{ text: "It lives here.", citations: [] }],
  gaps: [],
  partialReasons: [],
  abstention: null,
  suggestions: [],
};
const sse = (list: object[]) => list.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("");
const head = [
  { type: "start", messageId: "m1" },
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: "<!--answer-->\nIt lives here." },
];
const tail = [{ type: "text-end", id: "t" }, { type: "data-answer", data: answer }, { type: "finish" }];
const enc = new TextEncoder();

/** The scripted model of one turn: the test pushes SSE text and ends or errors it by hand. */
type Turn = { push: (chunks: object[]) => void; end: () => void; fail: () => void; crash: () => void };
let turn: Turn | undefined;
let live: LiveAnswers;
let posts: string[]; // the questions the engine stored: a duplicate turn would add one
let stored: boolean; // the answer is persisted (the turn's onFinish)
let engineGets: string[];

function makeTurn(): { turn: Turn; response: () => Response } {
  let c!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (x) => void (c = x) });
  return {
    turn: {
      push: (chunks) => c.enqueue(enc.encode(sse(chunks))),
      end: () => {
        stored = true;
        c.enqueue(enc.encode("data: [DONE]\n\n"));
        c.close();
      },
      crash: () => c.error(new Error("upstream died")),
      fail: () => {
        c.enqueue(enc.encode(sse([{ type: "error", errorText: "The model stopped answering." }])));
        c.close();
      },
    },
    response: () =>
      new Response(body, { headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" } }),
  };
}

const threadJson = () => ({
  id: "t1",
  productId: "p1",
  title: "t",
  updatedAt: 1,
  answers: stored ? [{ id: "a1", productId: "p1", question: "Where is it?", ...answer, evidence: [] }] : [],
});

const engine = http.createServer(async (req, res) => {
  const url = req.url!;
  const request = await toWebRequest(req);
  if (req.method === "GET") engineGets.push(url);
  const json = (status: number, value?: unknown) =>
    sendWebResponse(res, status === 204 ? new Response(null, { status }) : Response.json(value, { status }));
  if (req.method === "GET" && url.endsWith("/stream")) {
    return sendWebResponse(res, (await live.read("t1")) ?? new Response(null, { status: 204 }));
  }
  if (req.method === "GET") return json(200, threadJson());
  if (url.endsWith("/messages")) {
    const { text } = (await request.json()) as { text: string };
    const started = await live.start("t1", async () => {
      const t = makeTurn();
      turn = t.turn;
      return t.response();
    });
    if (!started) return json(409, { statusCode: 409, errorCode: "ANSWER_RUNNING", message: "An answer is still being written in this thread." });
    posts.push(text);
    return sendWebResponse(res, started);
  }
  return json(204);
});

type Route = { GET?: (r: Request, c: unknown) => Promise<Response>; POST?: (r: Request, c: unknown) => Promise<Response> };
const routes: Record<string, Route> = {};
let dropProxy = false; // the next proxied stream is cut in the middle
// The Next server: a request goes to the route handler its path names; the client going away aborts request.signal.
const proxy = http.createServer(async (req, res) => {
  const [, , , productId, , threadId, leaf] = req.url!.split("/");
  const handler = routes[leaf ?? "thread"]!;
  const ctl = new AbortController();
  res.on("close", () => ctl.abort());
  const web = await toWebRequest(req);
  const request = new Request(web, { signal: ctl.signal });
  const response = await (handler[req.method as "GET" | "POST"]!)(request, { params: Promise.resolve({ productId, threadId }) });
  if (dropProxy && response.body) {
    dropProxy = false;
    res.writeHead(response.status, [...response.headers].flat()).flushHeaders();
    const r = response.body.getReader();
    res.write((await r.read()).value);
    await r.cancel();
    return void res.destroy();
  }
  await sendWebResponse(res, response);
});

let chatTransport: typeof import("../src/lib/api/chat-transport").chatTransport;
let api: typeof import("../src/lib/api/client").api;
let wd: typeof import("../src/features/chat/resume-watchdog");
let keys: typeof import("../src/lib/api/client").keys;
const port = (s: http.Server) => (s.address() as AddressInfo).port;
before(async () => {
  await new Promise<void>((r) => engine.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  process.env.ENGINE_URL = `http://127.0.0.1:${port(engine)}`;
  process.env.ENGINE_ADMIN_TOKEN = "admin-token-for-test";
  process.env.NEXT_PUBLIC_API_BASE_URL = `http://127.0.0.1:${port(proxy)}/api`;
  const base = "../src/app/api/products/[productId]/threads/[threadId]";
  routes.thread = await import(`${base}/route`);
  routes.messages = await import(`${base}/messages/route`);
  routes.stream = await import(`${base}/stream/route`);
  ({ chatTransport } = await import("../src/lib/api/chat-transport"));
  ({ api, keys } = await import("../src/lib/api/client"));
  wd = await import("../src/features/chat/resume-watchdog");
});
after(() => {
  proxy.closeAllConnections();
  engine.closeAllConnections();
  proxy.close();
  engine.close();
});
beforeEach(() => {
  turn = undefined;
  live = new LiveAnswers();
  posts = [];
  engineGets = [];
  stored = false;
  dropProxy = false;
});

const hasAnswer = (m?: UIMessage) => !!m?.parts.some((p) => p.type === "data-answer");
const dropIncomplete = (m: UIMessage[]) => (m.at(-1)?.role === "assistant" && !hasAnswer(m.at(-1)) ? m.slice(0, -1) : m);
const until = async (ok: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 400 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(await ok(), "condition not reached");
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The wiring chat-view does, with a fake `online` source and no random spread. */
function session() {
  const events = new EventTarget();
  const log = { changes: [] as boolean[], gaveUp: 0 };
  const chat: Chat<UIMessage> = new Chat({
    id: "t1",
    transport: chatTransport("p1"),
    onError: (e) => dog.error(e),
    onFinish: ({ isError, isAbort }) => {
      if (!isError && !isAbort) dog.finish();
    },
  });
  const dog = wd.createWatchdog({
    events,
    random: () => 0,
    resume: () => chat.resumeStream({ body: { threadId: "t1" } }),
    drop: () => void (chat.messages = dropIncomplete(chat.messages)),
    answers: () => chat.messages.filter(hasAnswer).length,
    settle: (n) =>
      wd.settleThread(
        () => api.thread(keys.thread("p1", "t1")),
        n,
        (messages) => void (chat.messages = messages),
      ),
    giveUp: () => void log.gaveUp++,
    onChange: (r) => void log.changes.push(r),
  });
  return { chat, dog, events, log };
}
const send = (chat: Chat<UIMessage>) => chat.sendMessage({ text: "Where is it?" }, { body: { threadId: "t1" } });
const answers = (chat: Chat<UIMessage>) => chat.messages.filter(hasAnswer);

test("a connection cut mid-answer and a reconnect through the proxy replay the one turn: no duplicate question or answer", async () => {
  const { chat, events, log } = session();
  dropProxy = true;
  const sent = send(chat);
  await until(() => !!turn);
  turn!.push(head);
  await sent;
  assert.equal(chat.status, "error");
  turn!.push(tail);
  turn!.end(); // the turn finishes with nobody reading
  events.dispatchEvent(new Event("online"));
  await until(() => log.changes.length === 2);
  assert.deepEqual(log.changes, [true, false]);
  assert.equal(answers(chat).length, 1);
  assert.equal(chat.messages.filter((m) => m.role === "user").length, 1);
  assert.deepEqual(posts, ["Where is it?"], "one POST, one stored question");
  assert.equal(log.gaveUp, 0);
});

test("a reload after the answer completed reads 204 from the proxy and shows the stored answer without a new POST", async () => {
  const first = session();
  const sent = send(first.chat);
  await until(() => !!turn);
  turn!.push(head.concat(tail as never[]));
  turn!.end();
  await sent;
  await until(() => live.read("t1").then((r) => r === undefined));
  // A fresh page: no messages, resumes the thread.
  const page = session();
  page.dog.error(new TypeError("network")); // what a failed first resume reports
  await until(() => page.log.changes.length === 2 || page.log.gaveUp > 0);
  assert.deepEqual(posts, ["Where is it?"], "no new turn");
  assert.equal(answers(page.chat).length, 1, "the stored answer is shown");
  assert.equal(page.log.gaveUp, 0);
  page.dog.cancel();
});

test("a stalled model is visible as working, ends with its error, and the thread is free for the next question", async () => {
  const { chat, log, events } = session();
  const sent = send(chat);
  await until(() => !!turn);
  turn!.push(head);
  await sleep(50);
  assert.equal(chat.status, "streaming", "silent: no error yet, the answer is shown as it was");
  turn!.fail(); // the model deadline ends the stalled stream
  await sent;
  assert.deepEqual(log.changes, [true], "the watchdog shows the working state, not an error page");
  events.dispatchEvent(new Event("online"));
  await until(() => log.gaveUp === 1);
  assert.deepEqual(log.changes, [true, false]);
  assert.equal(answers(chat).length, 0);
  assert.deepEqual(posts, ["Where is it?"], "recovery reads; it never posts again");
  const next = session();
  void send(next.chat);
  await until(() => posts.length === 2);
  assert.deepEqual(posts, ["Where is it?", "Where is it?"], "the thread accepts a new question");
  turn!.end();
});

test("stale and slow readers hold bounded slots: past the cap a reader gets 429 through the proxy, and a closed reader frees its slot", async () => {
  live = new LiveAnswers({ maxReaders: 2, readerMs: 200 });
  const { chat, dog } = session();
  void send(chat);
  await until(() => !!turn);
  turn!.push(head);
  const stream = `http://127.0.0.1:${port(proxy)}/api/products/p1/threads/t1/stream`;
  const slow = new AbortController();
  const held = await fetch(stream, { signal: slow.signal }); // the second reader, never read
  assert.equal(held.status, 200);
  assert.equal((await fetch(stream)).status, 429, "over the cap");
  slow.abort(); // the client goes away: the proxy aborts its engine call, the engine cancels the reader
  await until(() => engineGets.length >= 2);
  let freed = 0;
  for (let i = 0; i < 100 && freed !== 200; i++) {
    const r = await fetch(stream, { signal: AbortSignal.timeout(500) }).catch(() => undefined);
    freed = r?.status ?? 0;
    await r?.body?.cancel();
    if (freed !== 200) await sleep(10);
  }
  assert.equal(freed, 200, "the slot came back");
  // Stale: the turn's own reader is closed by its deadline, the turn keeps running.
  await until(() => chat.status !== "streaming");
  assert.deepEqual(posts, ["Where is it?"]);
  dog.cancel(); // the cut reader started the watchdog
  turn!.push(tail);
  turn!.end();
  await until(() => live.read("t1").then((r) => r === undefined));
});

test("api restart: the live stream is gone, the client recovers to the persisted answer and sends no extra POST", async () => {
  const { chat, events, log } = session();
  dropProxy = true;
  const sent = send(chat);
  await until(() => !!turn);
  turn!.push(head);
  await sent;
  live = new LiveAnswers(); // restart: memory is empty
  stored = true; // the answer had reached the database before the restart
  events.dispatchEvent(new Event("online"));
  await until(() => log.changes.length === 2);
  assert.equal(answers(chat).length, 1);
  assert.deepEqual(posts, ["Where is it?"]);
  assert.equal(log.gaveUp, 0);
});

test("api restart before the answer was stored: the client ends in the failure path once, not an endless retry, with no extra POST", async () => {
  const { chat, events, log } = session();
  dropProxy = true;
  const sent = send(chat);
  await until(() => !!turn);
  turn!.push(head);
  await sent;
  live = new LiveAnswers(); // restart: the turn died with the process
  events.dispatchEvent(new Event("online"));
  await until(() => log.gaveUp === 1);
  assert.deepEqual(log.changes, [true, false]);
  assert.equal(answers(chat).length, 0);
  assert.deepEqual(posts, ["Where is it?"]);
});

test("an upstream stream that throws reaches the client as a broken connection: the watchdog starts, no clean end, no extra POST", async () => {
  const logged = console.error;
  console.error = () => undefined; // the api logs the thrown error
  try {
    const { chat, events, log } = session();
    const sent = send(chat);
    await until(() => !!turn);
    turn!.push(head);
    turn!.crash();
    await sent;
    assert.equal(chat.status, "error", "not a finished answer");
    assert.deepEqual(log.changes, [true], "the watchdog owns the turn");
    events.dispatchEvent(new Event("online"));
    await until(() => log.gaveUp === 1);
    assert.deepEqual(posts, ["Where is it?"]);
  } finally {
    console.error = logged;
  }
});

test("a reader past its lifetime is cut as a broken connection while the turn goes on: the client resumes and lands the answer without another POST", async () => {
  live = new LiveAnswers({ readerMs: 100 });
  const { chat, events, log } = session();
  const sent = send(chat);
  await until(() => !!turn);
  turn!.push(head);
  await sent; // the reader expired
  assert.equal(chat.status, "error");
  assert.deepEqual(log.changes, [true]);
  turn!.push(tail);
  turn!.end();
  events.dispatchEvent(new Event("online"));
  await until(() => log.changes.length === 2);
  assert.equal(answers(chat).length, 1);
  assert.deepEqual(posts, ["Where is it?"]);
  assert.equal(log.gaveUp, 0);
});

test("a thread opened while a later answer is being written shows it as its own turn, not joined to the one before", async () => {
  const { withAsked, settledMessages } = await import("../src/features/chat/lib/answer");
  const first = session();
  const sent = send(first.chat);
  await until(() => !!turn);
  turn!.push(head);
  const earlier: UIMessage[] = [
    { id: "q0", role: "user", parts: [{ type: "text", text: "Earlier?" }] },
    { id: "a0", role: "assistant", parts: [{ type: "data-answer", data: {} }] },
  ];
  let found = 0;
  const page: Chat<UIMessage> = new Chat({
    id: "t1",
    messages: earlier,
    transport: chatTransport("p1", () => {
      found++;
      page.messages = withAsked(page.messages);
    }),
  });
  const resumed = page.resumeStream({ body: { threadId: "t1" } });
  await until(() => page.status === "streaming");
  assert.equal(found, 1);
  assert.equal(hasAnswer(page.messages.at(-1)), false, "the new turn has no answer yet, so progress shows");
  assert.equal(settledMessages(page.messages, true).filter(hasAnswer).length, 1, "the earlier answer stays as it is");
  turn!.push(tail);
  turn!.end();
  await Promise.all([sent, resumed]);
  assert.equal(page.messages.filter(hasAnswer).length, 2);
  // Nothing running: no turn is added.
  await until(() => live.read("t1").then((r) => r === undefined));
  await page.resumeStream({ body: { threadId: "t1" } });
  assert.equal(found, 1);
});
