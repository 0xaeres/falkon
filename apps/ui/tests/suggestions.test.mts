// Questions built in the browser: from the Product's repositories, and from the files an answer cites.
import assert from "node:assert/strict";
import test from "node:test";
import type { Answer, Repository } from "@falkon/contracts";
import { followUps, starters } from "../src/features/chat/lib/suggestions";
import { makeAnswer, repositories, seedProducts } from "./mock-fixtures";

const repo = (name: string, state?: Repository["state"]): Repository => ({ ...repositories[0], id: name, name, state });

test("one repository: what it does, how it is configured, what it depends on", () => {
  assert.deepEqual(starters([repo("payments-api")]), [
    "What does payments-api do, and where does it start?",
    "How is payments-api configured?",
    "What does payments-api depend on?",
  ]);
});

test("several repositories: real names, one question about two of them", () => {
  assert.deepEqual(starters(["payments-api", "ledger-service", "checkout-web"].map((name) => repo(name))), [
    "How do payments-api and ledger-service work together?",
    "What does payments-api do, and where does it start?",
    "What does ledger-service depend on?",
  ]);
});

test("repositories Falkon has read come first; failed and skipped ones are not suggested", () => {
  const [first] = starters([repo("broken", "failed"), repo("later", "pending"), repo("web", "indexed"), repo("left-out", "skipped"), repo("api", "indexed")]);
  assert.equal(first, "How do web and api work together?");
  assert.match(starters([repo("broken", "failed")])[0], /broken/, "with nothing else, a real name is still better than none");
});

test("questions stay under 70 characters where the names allow", () => {
  const long = "enterprise-payments-orchestration-gateway";
  const questions = starters([repo(long), repo(`${long}-v2`), repo("api")]);
  assert.equal(questions.length, 3);
  assert.equal(new Set(questions).size, 3);
  assert.ok(questions.every((question) => question.length < 70), questions.join("\n"));
  assert.equal(starters([repo("x".repeat(90))]).length, 3);
});

test("a Product with thousands of repositories does not build every pair", () => {
  const started = performance.now();
  assert.equal(starters(Array.from({ length: 5000 }, (_, i) => repo(`service-${i}`)))[0], "How do service-0 and service-1 work together?");
  assert.ok(performance.now() - started < 500);
});

test("same-named repositories of two organizations are named once, and an empty Product still gets questions", () => {
  assert.equal(starters([repo("api"), { ...repo("api"), organization: "other" }])[0], "What does api do, and where does it start?");
  assert.equal(starters([]).length, 3);
  assert.doesNotMatch(starters([]).join(), /undefined/);
});

const answer = (question: string) => makeAnswer(seedProducts[0], question, "g-1");
const cites = (...paths: string[]): Answer => {
  const base = answer("refund");
  return { ...base, evidence: paths.map((path, i) => ({ ...base.evidence[0], id: i + 1, path })) };
};

test("follow-ups name the files the answer cites, two at most", () => {
  assert.deepEqual(followUps(answer("refund")), ["What else uses RefundDialog?", "What does refunds.controller depend on?"]);
});

test("the tests are asked about only when one was cited", () => {
  assert.deepEqual(followUps(cites("src/refund.ts", "src/refund.test.ts")), ["What else uses refund?", "What do the tests in refund.test.ts cover?"]);
  assert.deepEqual(followUps(cites("tests/test_refund.py")), ["What do the tests in test_refund.py cover?"]);
  assert.deepEqual(followUps(cites("src/contest.ts", "src/latest.ts")), ["What else uses contest?", "What does latest depend on?"]);
});

test("names that say nothing, settings and documents are left out", () => {
  assert.deepEqual(followUps(cites("src/index.ts", "README.md", "package.json", "app/page.tsx", ".github/workflows/ci.yml")), []);
});

test("nothing after a refusal or a reply, and nothing that was asked already", () => {
  assert.deepEqual(followUps(answer("overnight settlement")), []);
  assert.deepEqual(followUps({ ...answer("refund"), kind: "reply" }), []);
  assert.deepEqual(followUps(answer("refund"), ["what else uses refunddialog?"]), ["What else uses refunds.controller?", "What does RefundDialog depend on?"]);
  assert.deepEqual(followUps(cites("src/refund.ts"), ["What else uses refund?", "What does refund depend on?"]), []);
});
