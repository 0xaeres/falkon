// The thread a first question goes to: Stop while it is still being created means nothing is sent and nothing is left behind.
import assert from "node:assert/strict";
import test from "node:test";
import { createThreadMaker } from "../src/features/chat/lib/new-thread";

const maker = () => {
  const waiting: { answer: (id: string) => void; fail: (error: Error) => void }[] = [];
  const discarded: string[] = [];
  const threads = createThreadMaker({
    create: () => new Promise((resolve, reject) => waiting.push({ answer: (id) => resolve({ id }), fail: reject })),
    discard: (id) => void discarded.push(id),
  });
  return { threads, waiting, discarded };
};

test("a created thread is used", async () => {
  const { threads, waiting, discarded } = maker();
  const made = threads.make();
  assert.equal(threads.making(), true);
  waiting[0].answer("n1");
  assert.equal(await made, "n1");
  assert.equal(threads.making(), false);
  assert.deepEqual(discarded, []);
});

test("stopped while it is created: no thread to send to, and the late one is discarded", async () => {
  const { threads, waiting, discarded } = maker();
  const made = threads.make(async () => assert.fail("a stopped question is not claimed"));
  assert.equal(threads.cancel(), true);
  assert.equal(threads.making(), false);
  assert.equal(threads.cancel(), false, "nothing left to stop");
  waiting[0].answer("n1");
  assert.equal(await made, undefined);
  assert.deepEqual(discarded, ["n1"]);
});

test("asked again before the stopped one was created: only the second goes on", async () => {
  const { threads, waiting, discarded } = maker();
  const stopped = threads.make();
  threads.cancel();
  const again = threads.make();
  waiting[0].answer("n1");
  assert.equal(await stopped, undefined);
  assert.equal(threads.making(), true, "the late one does not end the second");
  waiting[1].answer("n2");
  assert.equal(await again, "n2");
  assert.deepEqual(discarded, ["n1"]);
});

test("stopped while the question is claimed: still nothing is sent", async () => {
  const { threads, waiting, discarded } = maker();
  const made = threads.make(async () => threads.cancel());
  waiting[0].answer("n1");
  assert.equal(await made, undefined);
  assert.deepEqual(discarded, ["n1"]);
});

test("a question another tab took leaves no thread", async () => {
  const { threads, waiting, discarded } = maker();
  const made = threads.make(async () => false);
  waiting[0].answer("n1");
  assert.equal(await made, undefined);
  assert.deepEqual(discarded, ["n1"]);
});

test("a failed creation is reported, unless it was stopped", async () => {
  const { threads, waiting, discarded } = maker();
  const failed = threads.make();
  waiting[0].fail(new Error("Falkon is unavailable."));
  await assert.rejects(failed, /unavailable/);
  assert.equal(threads.making(), false);
  const stopped = threads.make();
  threads.cancel();
  waiting[1].fail(new Error("late"));
  assert.equal(await stopped, undefined);
  assert.deepEqual(discarded, []);
});
