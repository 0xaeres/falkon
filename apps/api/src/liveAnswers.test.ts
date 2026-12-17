import assert from "node:assert/strict";
import { test } from "node:test";
import { LiveAnswers } from "./liveAnswers";
import { metrics } from "./telemetry/runtime";

const enc = new TextEncoder();
const text = async (r: Response | undefined) =>
  r ? await r.text() : undefined;

/** A turn whose chunks the test pushes by hand. */
function turn() {
  let c!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (x) => void (c = x) });
  return {
    make: async () =>
      new Response(body, { headers: { "content-type": "text/event-stream" } }),
    push: (s: string) => c.enqueue(enc.encode(s)),
    end: () => c.close(),
    fail: (e: Error) => c.error(e),
  };
}
const tick = () => new Promise((r) => setTimeout(r, 10));

test("a dropped live reader is counted and a resume replays the turn", async () => {
  const live = new LiveAnswers();
  const t = turn();
  const first = (await live.start("private-thread", t.make))!;
  t.push("one");
  const reader = first.body!.getReader();
  await reader.read();
  await reader.cancel();
  const resumed = (await live.read("private-thread"))!;
  t.push("two");
  t.end();
  assert.equal(await resumed.text(), "onetwo");
  const scrape = await metrics.metrics();
  assert.match(scrape, /^# HELP falkon_chat_stream_drops_total .*disconnect and reader_timeout count per reader.*buffer_limit and stream_error count per turn\.$/m);
  assert.match(scrape, /falkon_chat_stream_drops_total\{outcome="disconnect"\} 1/);
  assert.match(scrape, /falkon_chat_stream_recoveries_total 1/);
  assert.doesNotMatch(scrape, /private-thread/);
});

test("a make() that throws releases the thread: the error reaches the caller and a retry is not refused", async () => {
  const live = new LiveAnswers();
  await assert.rejects(
    live.start("t", async () => Promise.reject(new Error("no model"))),
    /no model/,
  );
  assert.equal(await live.read("t"), undefined);
  const t = turn();
  const first = await live.start("t", t.make);
  assert.ok(first, "a retry on the same id starts");
  t.end();
  await first!.text();
});

test("a stream error mid-answer ends the turn: the buffer is released and a resume is undefined", async () => {
  const live = new LiveAnswers();
  const errors = console.error;
  console.error = () => undefined;
  try {
    const t = turn();
    const r = (await live.start("t", t.make))!;
    t.push("a");
    t.fail(new Error("model died"));
    await assert.rejects(text(r), /interrupted/, "the reader fails, not a clean end");
    await tick();
    assert.equal(await live.read("t"), undefined);
    const again = turn();
    assert.ok(
      await live.start("t", again.make),
      "the next turn is not refused",
    );
    again.end();
  } finally {
    console.error = errors;
  }
});

test("two readers get the same chunks from the first one; a cancelled reader does not block a later one", async () => {
  const live = new LiveAnswers();
  const t = turn();
  const first = (await live.start("t", t.make))!;
  t.push("one,");
  const late = (await live.read("t"))!;
  const dropped = (await live.read("t"))!.body!.getReader();
  await dropped.read();
  await dropped.cancel();
  t.push("two");
  t.end();
  assert.deepEqual(
    [await first.text(), await late.text()],
    ["one,two", "one,two"],
  );
  assert.equal(await live.read("t"), undefined, "released once it ended");
});

test("a second start on a running thread is refused, also while the first is still starting", async () => {
  const live = new LiveAnswers();
  let release!: () => void;
  const t = turn();
  const starting = live.start("t", async () => {
    await new Promise<void>((r) => (release = r));
    return t.make();
  });
  assert.equal(await live.start("t", t.make), undefined);
  const resumed = live.read("t");
  release();
  t.push("x");
  t.end();
  assert.equal(
    await text(await resumed),
    "x",
    "a resume in the starting window waits for the turn rather than seeing none",
  );
  assert.equal(await (await starting)!.text(), "x");
});

test("stop aborts the signal make() was given", async () => {
  const live = new LiveAnswers();
  let signal!: AbortSignal;
  const t = turn();
  await live.start("t", async (s) => ((signal = s), t.make()));
  live.stop("t");
  assert.equal(signal.aborted, true);
  t.end();
});

test("a turn past the replay byte cap is stopped, its readers end, and the buffer is released", async () => {
  const live = new LiveAnswers({ maxBytes: 4 });
  let signal!: AbortSignal;
  const t = turn();
  const r = (await live.start("t", async (s) => ((signal = s), t.make())))!;
  t.push("ab");
  t.push("cdef");
  await assert.rejects(text(r), /interrupted/, "readers fail so the client recovers");
  assert.equal(signal.aborted, true, "the model run is aborted");
  await tick();
  assert.equal(await live.read("t"), undefined);
});

test("a reader past the cap is refused with 429 and a freed slot is reusable", async () => {
  const live = new LiveAnswers({ maxReaders: 2 });
  const t = turn();
  const first = (await live.start("t", t.make))!;
  const second = (await live.read("t"))!;
  const third = (await live.read("t"))!;
  assert.equal(third.status, 429);
  assert.equal(third.headers.get("retry-after"), "5");
  await second.body!.cancel();
  const again = (await live.read("t"))!;
  assert.equal(again.status, 200, "a cancelled reader frees its slot");
  t.push("x");
  t.end();
  assert.deepEqual([await first.text(), await again.text()], ["x", "x"]);
});

test("a stale reader is closed after its lifetime and frees its slot while the turn goes on", async () => {
  const live = new LiveAnswers({ maxReaders: 1, readerMs: 30 });
  const t = turn();
  const first = (await live.start("t", t.make))!;
  await assert.rejects(text(first), /interrupted/, "the reader errors at its deadline, not a clean end");
  const next = (await live.read("t"))!;
  assert.equal(next.status, 200, "the turn still runs and its slot is free");
  t.push("late");
  t.end();
  assert.equal(await next.text(), "late");
});

test("cancelling a reader settles its pending pull and leaves no wake callback behind", async () => {
  const live = new LiveAnswers();
  const t = turn();
  await live.start("t", t.make);
  const reader = (await live.read("t"))!.body!.getReader();
  const pending = reader.read();
  await tick();
  const entry = (live as unknown as { live: Map<string, { wake: Set<unknown>; readers: number }> }).live.get("t")!;
  assert.deepEqual([entry.wake.size, entry.readers], [2, 2], "start() reader and this one wait");
  await reader.cancel();
  assert.deepEqual(await pending, { done: true, value: undefined });
  assert.deepEqual([entry.wake.size, entry.readers], [1, 1], "only the start() reader remains");
  t.end();
});
