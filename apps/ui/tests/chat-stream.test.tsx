// Streaming weight: finished answers are computed once however many chunks arrive, and the progress shimmer is CSS only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Chat } from "@ai-sdk/react";
import type { UIMessage, UIMessageChunk } from "ai";
import { answersToMessages, messagesToAnswers, type Answer } from "@falkon/contracts";
import { Shimmer } from "../src/components/ai-elements/shimmer";
import { hasAnswer, settledMessages, stableAnswers } from "../src/features/chat/lib/answer";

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

test("the progress text shimmers by CSS and stands still and readable under reduced motion", () => {
  const html = renderToStaticMarkup(<Shimmer as="span">Writing a grounded answer</Shimmer>);
  assert.match(html, /^<span [^>]*>Writing a grounded answer<\/span>$/);
  assert.match(html, /animate-shimmer/);
  assert.match(html, /motion-reduce:animate-none/);
  assert.match(html, /motion-reduce:\[--bg:none\]/);
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  assert.match(css, /--animate-shimmer:\s*shimmer 2s linear infinite/);
  assert.match(css, /@keyframes shimmer\s*\{\s*from\s*\{\s*background-position:\s*100% center;\s*\}\s*to\s*\{\s*background-position:\s*0% center;/);
});
