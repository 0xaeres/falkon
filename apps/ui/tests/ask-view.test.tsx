// What Ask draws for each outcome: proof beside its words, gaps in one block, a refusal that explains, and the wait for the first index.
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ABSTENTION_INCOMPLETE, type Answer } from "@falkon/contracts";
import { Home } from "../src/features/chat/components/home";
import { RepositoryCount } from "../src/features/chat/components/repository-count";
import { Reading } from "../src/features/chat/components/reading";
import { Sources, sourceText } from "../src/features/chat/components/sources";
import { AnswerBody } from "../src/features/chat/components/turn";
import { makeAnswer, makeStatus, seedProducts } from "./mock-fixtures";

const product = seedProducts[0];
const ask = (question: string) => makeAnswer(product, question, "g-1");
const nothing = () => {};
const body = (answer: Answer, props: Partial<Parameters<typeof AnswerBody>[0]> = {}) =>
  renderToStaticMarkup(
    <AnswerBody
      answer={answer}
      newest
      newIndex={false}
      asked={[answer.question]}
      copied={false}
      active={null}
      productName={product.name}
      onCopy={nothing}
      onCite={nothing}
      onShow={nothing}
      onAsk={nothing}
      {...props}
    />,
  );
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((match) => match[1].replace(/<[^>]+>/g, "").trim());

test("the open source lights its number and its sentence, and only its card shows code", () => {
  const answer = ask("refund");
  const html = body(answer, { active: 2 });
  assert.match(html, /aria-label="Read source 2" aria-pressed="true"/);
  assert.match(html, /aria-label="Read source 1" aria-pressed="false"/);
  assert.equal((html.match(/data-lit="true"/g) ?? []).length, 1);
  assert.match(html, /data-lit="true">The payments-api handler/);
  const cards = renderToStaticMarkup(<Sources answer={answer} open={2} onOpen={nothing} />);
  assert.equal((cards.match(/aria-expanded="true"/g) ?? []).length, 1);
  assert.deepEqual([...cards.matchAll(/aria-label="(Code of source \d)"/g)].map((match) => match[1]), ["Code of source 2"]);
});

test("a long repository id shows its short name, and an excerpt with no lit line says where it starts", () => {
  const answer = ask("refund");
  const evidence = [{ ...answer.evidence[0], repository: "github.example.com/acme/checkout-web", highlightedLines: [], startLine: 7 }];
  assert.match(renderToStaticMarkup(<Sources answer={{ ...answer, evidence }} open={null} onOpen={nothing} />).replaceAll("<!-- -->", ""), />checkout-web, line 7</);
});

test("a long revision is short on screen and whole in its title, for a screen reader, and in what is copied", () => {
  const revision = "0123456789abcdef0123456789abcdef01234567";
  const source = { ...ask("refund").evidence[0], revision };
  const html = renderToStaticMarkup(<Sources answer={{ ...ask("refund"), evidence: [source] }} open={source.id} onOpen={nothing} />);
  assert.match(html, new RegExp(`title="${revision}"`));
  assert.match(html, /<span aria-hidden="true">0123456789<\/span>/);
  assert.match(html, new RegExp(`<span class="sr-only">${revision}</span>`));
  const copied = sourceText(source);
  assert.ok(copied.startsWith(source.code.join("\n")), "the code comes first, as it is");
  assert.ok(copied.endsWith(`${source.repository} ${source.path}, lines ${source.startLine} to ${source.startLine + source.code.length - 1}, at ${revision}`));
});

test("on the first visit one button is filled: Try it steps back once the box has text", () => {
  const home = (typing: boolean) =>
    renderToStaticMarkup(<Home productId="p" starters={["One?", "Two?"]} recent={[]} typing={typing} onScroll={nothing} composer={null} onAsk={nothing} />);
  const button = (html: string) => /<button[^>]*>(?=(?:(?!<\/button>)[\s\S])*Try it)/.exec(html)![0];
  assert.match(button(home(false)), /data-variant="default"/);
  assert.match(button(home(true)), /data-variant="outline"/);
});

test("beside a follow-up the repository count is a number on a phone, with its whole name kept", () => {
  const html = renderToStaticMarkup(<RepositoryCount product={product} status={makeStatus(product)} compact />);
  assert.match(html, /<span class="[^"]*max-md:sr-only[^"]*">Reads \d+ repositories</);
  assert.match(html, /<span class="[^"]*md:hidden[^"]*" aria-hidden="true">/);
  assert.doesNotMatch(html, /<button[^>]*max-md:hidden/);
});

test("gaps and partial reasons share one block, a gap reads as one sentence, and the display cap is a note outside it", () => {
  const answer = { ...ask("refund"), partialReasons: ["1 reference could not be verified.", "8 references were not shown (limit 40)."] };
  const html = body(answer);
  assert.equal((html.match(/What Falkon couldn’t see/g) ?? []).length, 1);
  const block = /<section[\s\S]*?<\/section>/.exec(html)![0];
  assert.match(block, /<p>The handler calls @acme\/fraud-check, which is outside Payments Platform\. Falkon can’t say whether it writes anything\.<\/p>/);
  assert.match(block, /couldn’t be checked against your code/);
  assert.doesNotMatch(block, /limit 40/);
  assert.match(html, /limit 40/);
});

test("a refusal gives advice as text, and follow-ups belong to the newest answer only", () => {
  const refusal = body(ask("overnight settlement"));
  assert.match(refusal, /Falkon isn’t answering this one/);
  assert.match(refusal, /<li>Ask what the batch job does on failure/);
  assert.ok(!buttons(refusal).some((text) => text.includes("batch job")));
  assert.doesNotMatch(refusal, /Ask next/);
  assert.match(body(ask("refund")), /Ask next/);
  assert.doesNotMatch(body(ask("refund"), { newest: false }), /Ask next/);
});

test("an answer that was cut off is not a refusal: it offers to ask again", () => {
  const html = body({ ...ask("overnight settlement"), abstention: ABSTENTION_INCOMPLETE, evidence: [], suggestions: [] });
  assert.match(html, /This answer did not finish/);
  assert.ok(buttons(html).includes("Ask again"));
});

const reading = (states: ("pending" | "indexing" | "indexed" | "failed" | "skipped")[], status = {}, chosen = "") =>
  renderToStaticMarkup(
    <Reading
      product={{ ...product, repositories: states.map((state, i) => ({ ...product.repositories[0], id: `r${i}`, name: `repo-${i}`, revision: "", state })) }}
      status={{ ...makeStatus(product), generation: null, build: "building", gaps: [], ...status }}
      chosen={chosen}
      onChoose={nothing}
    />,
  );

test("the wait names each repository's state in plain words and never a percentage", () => {
  const html = reading(["indexed", "indexing", "pending", "failed", "skipped"]);
  for (const word of ["Read", "Reading", "Waiting", "Failed", "Skipped"]) assert.match(html, new RegExp(`>${word}<`));
  assert.doesNotMatch(html.replace(/<[^>]+>/g, " "), /%/);
  assert.equal((html.match(/role="radio"/g) ?? []).length, 3);
  assert.doesNotMatch(html, /Remove my question/);
});

test("a question of the person's own is listed as chosen, with a way to remove it", () => {
  const html = reading(["indexing"], {}, "Who owns the nightly import?");
  assert.match(html, /aria-checked="true"[\s\S]*Who owns the nightly import\?/);
  assert.match(html, /Remove my question/);
  assert.match(html, /Your question is saved/);
});

test("when nothing could be read, it says so and leads to Index health", () => {
  const html = reading(["failed"], { build: "failed" });
  assert.match(html, /Falkon couldn’t read your code/);
  assert.match(html, new RegExp(`href="/${product.id}/status"`));
  assert.doesNotMatch(html, /role="radio"/);
  assert.match(reading(["skipped", "skipped"], { build: "idle" }), /There is nothing to read yet/);
});

test("only the newest turn's Ask again is warm, and it steps back while the box has text", () => {
  const answer = { ...makeAnswer(seedProducts[0], "Why?", "g-1"), kind: "abstention" as const, abstention: ABSTENTION_INCOMPLETE, evidence: [] };
  const button = (newest: boolean, typing: boolean) =>
    renderToStaticMarkup(
      <AnswerBody answer={answer} newest={newest} typing={typing} newIndex={false} asked={[]} copied={false} active={null} productName="P" onCopy={() => {}} onCite={() => {}} onShow={() => {}} onAsk={() => {}} />,
    ).match(/<button[^>]*data-variant="(\w+)"[^>]*>Ask again/)![1];
  assert.equal(button(true, false), "default");
  assert.equal(button(true, true), "outline");
  assert.equal(button(false, false), "outline");
});
