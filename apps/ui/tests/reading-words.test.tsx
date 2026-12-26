import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Reading } from "../src/features/chat/components/reading";
import { makeStatus, seedProducts } from "./mock-fixtures";

// Sync now reads everything again, so this page cannot call anything "first".
test("the Reading page words hold for a first build and for reading again", () => {
  const status = { ...makeStatus(seedProducts[0]), generation: null, build: "building" as const };
  for (const chosen of ["", "Where are retries set?"]) {
    const html = renderToStaticMarkup(<Reading product={seedProducts[0]} status={status} chosen={chosen} onChoose={() => {}} />);
    assert.doesNotMatch(html.replaceAll('id="first-question"', "").replaceAll('"first-question"', ""), /first/i);
    assert.match(html, />Your question</);
    assert.match(html, /as soon as a repository has been read/);
  }
});

const unread = { ...makeStatus(seedProducts[0]), generation: null, build: "failed" as const, gaps: [] };
const page = (status: Parameters<typeof Reading>[0]["status"], tester = false) =>
  renderToStaticMarkup(<Reading product={seedProducts[0]} status={status} chosen="" tester={tester} onChoose={() => {}} />);
const skipped = seedProducts[0].repositories.map((repo) => ({ count: 1, title: "Repository skipped", detail: repo.id }));

test("testers are sent to whoever runs Falkon, not to Settings or a retry they do not have", () => {
  for (const status of [unread, { ...unread, build: "idle" as const, gaps: skipped }]) {
    assert.match(page(status, true), /Ask whoever runs Falkon to look\./);
    assert.doesNotMatch(page(status, true), /Settings|try again/);
    assert.doesNotMatch(page(status), /whoever runs Falkon/);
  }
});

test("Reading takes each repository's state from the live gaps, as Index health does", () => {
  const html = page({ ...unread, build: "idle", gaps: skipped });
  assert.match(html, /There is nothing to read yet/);
  assert.match(html, />Skipped</);
});

test("no repository reads on under a build that failed", () => {
  const reading = { ...seedProducts[0], repositories: seedProducts[0].repositories.map((repo) => ({ ...repo, state: "indexing" as const })) };
  const html = renderToStaticMarkup(<Reading product={reading} status={unread} chosen="" onChoose={() => {}} />);
  assert.match(html, /Not read/);
  assert.doesNotMatch(html, />Reading<|animate-reading/);
});
