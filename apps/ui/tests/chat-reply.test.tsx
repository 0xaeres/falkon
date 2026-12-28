import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import type { Answer } from "@falkon/contracts";
import { ReplyBody } from "../src/features/chat/components/reply-body";
import { answerText, checkedLine, discardable, filesRead, firstCited, isCapNote, unseen } from "../src/features/chat/lib/answer";
import { makeAnswer, seedProducts } from "./mock-fixtures";

const reply: Answer = {
  id: "a1",
  productId: "p",
  question: "hey",
  generation: "g-1",
  kind: "reply",
  paragraphs: [{ text: "Hi! I can **search** this Product.", citations: [] }],
  evidence: [],
  gaps: [],
  partialReasons: [],
  abstention: null,
  suggestions: ["What does this Product do?", "Where is auth?"],
};

test("a reply renders as prose with questions to ask, never as a refusal", () => {
  const html = renderToStaticMarkup(<ReplyBody answer={reply} onAsk={() => {}} />);
  assert.match(html, /<strong>search<\/strong>/);
  assert.match(html, /Try asking/);
  assert.match(html, /<button[^>]*>.*What does this Product do\?/);
  assert.doesNotMatch(html, /isn’t answering/);
});

const ask = (question: string) => makeAnswer(seedProducts[0], question, "g-1");
test("one line says how an answer was checked", () => {
  const refund = ask("refund");
  assert.equal(checkedLine(refund), "Checked against 3 sources in 3 repositories");
  assert.equal(checkedLine({ ...refund, evidence: refund.evidence.slice(0, 1) }), "Checked against 1 source in 1 repository");
  assert.equal(checkedLine(ask("payload")), "Partly checked, against 2 sources in 2 repositories");
  assert.equal(checkedLine(ask("settlement")), "Searched your code. Not enough proof to answer");
  assert.equal(checkedLine(reply), "");
});

test("what Falkon couldn't see is said in the reader's words", () => {
  assert.deepEqual(unseen(ask("refund")), [
    "The handler calls @acme/fraud-check, which is outside Payments Platform. Falkon can’t say whether it writes anything.",
  ]);
  const said = (reason: string) => unseen({ ...reply, partialReasons: [reason] })[0];
  assert.match(said("1 reference could not be verified."), /^One place this answer points to couldn’t be checked/);
  assert.match(said("2 references could not be verified."), /^2 places this answer points to couldn’t be checked/);
  assert.match(said("The agent stopped at its step limit, so the answer may be incomplete."), /something may be missing/);
  assert.equal(said("Anything the engine adds later."), "Anything the engine adds later.");
  assert.equal(said("8 references were not shown (limit 40)."), undefined, "the display cap is a note, not a gap");
});

test("the first source open is the first one the text cites", () => {
  assert.equal(firstCited(ask("payload")), 4);
  const refund = ask("refund");
  assert.equal(firstCited({ ...refund, paragraphs: [{ text: "None.", citations: [] }, { text: "A [3] then [2].", citations: [2, 3] }] }), 3);
  assert.equal(firstCited(ask("settlement")), 1, "a refusal cites nothing: the first thing found");
  assert.equal(firstCited(reply), undefined);
});

test("files read are counted once each", () => {
  const source = (path: string) => ({ type: "data-source" as const, data: { type: "file", repo: "r", path } });
  assert.equal(filesRead({ id: "m", role: "assistant", parts: [source("a.ts"), source("b.ts"), source("a.ts")] }), 2);
  assert.equal(filesRead({ id: "u", role: "user", parts: [] }), 0);
});

test("copy text per kind", () => {
  assert.equal(answerText(reply), "Hi! I can **search** this Product.");
  assert.equal(
    answerText({
      ...reply,
      kind: "abstention",
      paragraphs: [],
      abstention: "None.",
    }),
    "None.",
  );
});

test("a thread made for a first message that failed is discarded; one with an answer or an older thread is not", () => {
  const user: UIMessage = {
    id: "u",
    role: "user",
    parts: [{ type: "text", text: "q" }],
  };
  const answered: UIMessage = {
    id: "a",
    role: "assistant",
    parts: [{ type: "data-answer", data: {} }],
  };
  assert.equal(discardable(true, [user]), true);
  assert.equal(discardable(true, []), true);
  assert.equal(discardable(true, [user, answered]), false);
  assert.equal(discardable(false, [user]), false);
  const partial: UIMessage = {
    id: "p",
    role: "assistant",
    parts: [{ type: "text", text: "half" }],
  };
  assert.equal(
    discardable(true, [user, partial]),
    false,
    "the server accepted the question: the thread holds it",
  );
});

test("the evidence display cap is a note; unverified references and the step cap stay warnings", () => {
  assert.equal(isCapNote("1 reference was not shown (limit 40)."), true);
  assert.equal(isCapNote("8 references were not shown (limit 40)."), true);
  assert.equal(isCapNote("2 references could not be verified."), false);
  assert.equal(
    isCapNote(
      "The agent stopped at its step limit, so the answer may be incomplete.",
    ),
    false,
  );
});
