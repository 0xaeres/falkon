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
