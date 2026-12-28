// Streaming weight: finished answers are computed once however many chunks arrive, and progress says only what the stream did.
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Chat } from "@ai-sdk/react";
import type { UIMessage, UIMessageChunk } from "ai";
import { answersToMessages, messagesToAnswers, type Answer } from "@falkon/contracts";
import { Progress } from "../src/features/chat/components/progress";
import { ApiError } from "../src/lib/api/client";
import { hasAnswer, refused, searched, settledMessages, stableAnswers } from "../src/features/chat/lib/answer";

const stored = (id: string): Answer => ({
  id,
  productId: "p",
  question: `Question ${id}`,
  generation: "g-1",
  kind: "grounded",
  paragraphs: [{ text: "Stored.", citations: [] }],
  evidence: [],
  gaps: [],
  partialReasons: [],
  abstention: null,
  suggestions: [],
});

test("finished answers are computed once while a new answer streams, then once more when it arrives", async () => {
  const chunks: UIMessageChunk[] = [
    { type: "start", messageId: "a3" },
    { type: "text-start", id: "t" },
    ...Array.from({ length: 20 }, (_, i): UIMessageChunk => ({ type: "text-delta", id: "t", delta: `w${i} ` })),
    { type: "text-end", id: "t" },
    { type: "data-answer", data: stored("a3") },
    { type: "finish" },
  ];
  const chat: Chat<UIMessage> = new Chat({
    messages: answersToMessages([stored("a1"), stored("a2")]) as UIMessage[],
    transport: {
      sendMessages: async () =>
        new ReadableStream({
          start(c) {
            chunks.forEach((chunk) => c.enqueue(chunk));
            c.close();
          },
        }),
      reconnectToStream: async () => null,
    },
  });
  let computed = 0;
  const toAnswers = stableAnswers((...args) => (computed++, messagesToAnswers(...args)));
  const whileStreaming: Answer[][] = [];
  const read = () => {
    const last = chat.messages.at(-1);
    const streaming = !hasAnswer(last);
    const answers = toAnswers("p", settledMessages(chat.messages, streaming));
    if (streaming) whileStreaming.push(answers);
  };
  read();
  computed = 0;
  chat["~registerMessagesCallback"](read);
  await chat.sendMessage({ text: "Third?" });
  assert.ok(whileStreaming.length > 20, "every chunk was read");
  assert.equal(new Set(whileStreaming).size, 1, "one list for the whole stream");
  assert.equal(computed, 1, "only the arrival recomputes");
  assert.deepEqual(toAnswers("p", chat.messages).map((a) => a.id), ["a1", "a2", "a3"]);
});

test("a changed Product or a replaced message recomputes", () => {
  const messages = answersToMessages([stored("a1")]) as UIMessage[];
  const toAnswers = stableAnswers();
  const first = toAnswers("p", messages);
  assert.equal(toAnswers("p", [...messages]), first);
  assert.equal(toAnswers("q", messages)[0]!.productId, "q", "same messages, other Product");
  toAnswers("p", messages);
  assert.deepEqual(toAnswers("p", answersToMessages([stored("a8")]) as UIMessage[]).map((a) => a.id), ["a8"], "same Product and length, other messages");
  assert.deepEqual(toAnswers("p", answersToMessages([stored("a9")]) as UIMessage[]).map((a) => a.id), ["a9"]);
});

const progress = (props: Partial<Parameters<typeof Progress>[0]>) =>
  renderToStaticMarkup(<Progress repositories={4} searching={false} files={0} writing={false} reconnecting={false} {...props} />);
const steps = (html: string) => [...html.matchAll(/<li[^>]*>([^<]*)/g)].map((match) => match[1]);

test("progress names only what the stream has said, and counts in plain words", () => {
  assert.deepEqual(steps(progress({})), ["Reading your question"], "nothing was searched yet");
  assert.deepEqual(steps(progress({ writing: true })), ["Reading your question", "Writing the answer"], "a reply that used no tool");
  assert.deepEqual(steps(progress({ searching: true })), ["Searching 4 repositories"]);
  assert.deepEqual(steps(progress({ searching: true, repositories: 1, files: 1 })), ["Searching 1 repository", "Reading 1 file"]);
  assert.deepEqual(steps(progress({ searching: true, files: 3, writing: true })), ["Searching 4 repositories", "Reading 3 files", "Writing the answer"]);
  assert.deepEqual(steps(progress({ searching: true, writing: true })), ["Searching 4 repositories", "Writing the answer"], "no file was named");
  assert.deepEqual(steps(progress({ searching: true, files: 3, reconnecting: true })), ["The connection dropped. Picking the answer up again"]);
});

test("searching is what a tool or a found file says, not reasoning or words", () => {
  const message = (...parts: object[]) => ({ id: "m", role: "assistant", parts }) as UIMessage;
  assert.equal(searched(undefined), false);
  assert.equal(searched(message({ type: "step-start" }, { type: "reasoning", text: "Hm" }, { type: "text", text: "Hello" })), false);
  assert.equal(searched(message({ type: "tool-grep", toolCallId: "1", state: "input-streaming" })), true);
  assert.equal(searched(message({ type: "dynamic-tool", toolName: "grep", toolCallId: "1", state: "input-available", input: {} })), true);
  assert.equal(searched(message({ type: "data-source", data: { path: "a.ts" } })), true);
});

test("the feather moves by CSS while Falkon works, and stands still under reduced motion", () => {
  assert.match(progress({}), /<path[^>]*catch-light[^>]*motion-reduce:animate-none/);
});

test("a send counts as refused only when the engine cannot have stored the question", () => {
  for (const status of [400, 401, 409, 429, 503]) assert.equal(refused(new ApiError("No.", status)), true, String(status));
  // A broken gateway or a lost connection: it may have arrived, so it is not sent again without being asked.
  for (const error of [new ApiError("?", 500), new ApiError("?", 502), new ApiError("?", 504), new TypeError("Failed to fetch")]) assert.equal(refused(error), false);
});

test("a reload that lands after a new send keeps what was sent, in its place", async () => {
  const { mergeReload } = await import("../src/features/chat/lib/answer");
  const say = (id: string, role: "user" | "assistant") => ({ id, role, parts: [{ type: "text" as const, text: id }] });
  // The resumed turn has a placeholder question; the stored thread knows the real one.
  const resumed = [say("q0", "user"), say("a0", "assistant"), say("resumed-2", "user"), say("late", "assistant")];
  const stored = [say("q0", "user"), say("a0", "assistant"), say("q1", "user"), say("a1", "assistant")];
  const ids = (list: { id: string }[]) => list.map((m) => m.id);
  assert.deepEqual(ids(mergeReload(resumed, stored, resumed.length)), ids(stored));
  const sentSince = [...resumed, say("follow-up", "user"), say("writing", "assistant")];
  assert.deepEqual(ids(mergeReload(sentSince, stored, resumed.length)), [...ids(stored), "follow-up", "writing"]);
  // A reload that does not hold the resumed answer yet must not take it off the page.
  assert.deepEqual(ids(mergeReload(sentSince, stored.slice(0, 2), resumed.length)), ids(sentSince));
});
