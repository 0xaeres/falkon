// Connect's try-it question and copying, Search's examples and dead ends, Settings' order, and the error page.
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SWRConfig } from "swr";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import ErrorPage from "../src/app/error";
import NotFound from "../src/app/not-found";
import AccountForm from "../src/app/account/account-form";
import { WorkspaceShell } from "../src/components/layout/workspace-shell";
import { ConnectView } from "../src/features/connect/connect-view";
import { connectSnippets } from "../src/features/connect/connect";
import { copyOrSelect } from "../src/features/connect/copy";
import { starters } from "../src/features/chat/lib/suggestions";
import type { SearchResponse } from "@falkon/contracts";
import { afterTyping, examples, likelyCause, searchFailure, searchWords } from "../src/features/search/query";
import { NoResults, SearchResults } from "../src/features/search/search-view";
import { changeThenReload, removeProduct, SettingsView } from "../src/features/status/settings-view";
import { ErrorState } from "../src/components/ui/primitives";
import { api, ApiError } from "../src/lib/api/client";
import { seedProducts } from "./mock-fixtures";

const product = seedProducts[0];
const router = {} as AppRouterInstance;
const inShell = (page: string, node: React.ReactNode) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={`/${product.id}/${page}`}>
        <SWRConfig value={{ provider: () => new Map() }}>
          <WorkspaceShell productId={product.id} initialProduct={product}>
            {node}
          </WorkspaceShell>
        </SWRConfig>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  ).match(/<main[\s\S]*<\/main>/)![0];
const connect = (isDefault: boolean) => {
  const url = `http://127.0.0.1:3001/mcp/${product.id}`;
  return inShell("connect", <ConnectView apiKey={false} isDefault={isDefault} url={url} snippets={connectSnippets(product.id, url, "none")} />);
};

test("Connect: each client says how to check it and offers one question about these repositories", () => {
  const html = connect(true);
  const question = `Use Falkon: ${starters(product.repositories)[0]}`;
  assert.equal(html.split(question).length - 1, 3);
  assert.equal((html.match(/aria-label="Copy the question"/g) ?? []).length, 3);
  assert.equal((html.match(/falkon-payments-platform<\/code> (should|is)/g) ?? []).length, 3);
  assert.doesNotMatch(html, /is connected\.|You’re connected|Connected</);
});

test("Connect: the command's Copy is the one filled button of its panel, and the rest sits in a closed Details", () => {
  const html = connect(true);
  assert.equal((html.match(/<button[^>]*data-variant="default"/g) ?? []).length, 3); // one per client panel, one panel shown
  assert.match(html, /<details(?![^>]*\sopen)[^>]*>[\s\S]*aria-label="Tools"/);
  assert.match(html, /FALKON_MCP_URL/);
  assert.doesNotMatch(connect(false), /FALKON_MCP_URL/);
});

test("copy: a refused or missing clipboard leaves the text selected", async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const set = (value: unknown) => Object.defineProperty(globalThis, "navigator", { value, configurable: true });
  const selected: unknown[] = [];
  Object.assign(globalThis, { getSelection: () => ({ selectAllChildren: (node: unknown) => selected.push(node) }) });
  const node = {} as Node;
  try {
    set({});
    assert.equal(await copyOrSelect("x", () => node), "failed");
    set({ clipboard: { writeText: () => Promise.reject(new Error("denied")) } });
    assert.equal(await copyOrSelect("x", () => node), "failed");
    set({ clipboard: { writeText: async () => {} } });
    assert.equal(await copyOrSelect("x", () => assert.fail("nothing to select")), "copied");
  } finally {
    if (saved) Object.defineProperty(globalThis, "navigator", saved);
    delete (globalThis as { getSelection?: unknown }).getSelection;
  }
  assert.deepEqual(selected, [node, node]);
});

test("copy: a note goes when its selection moves or another copy starts", async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
  let selection = "";
  const listeners = new Set<() => void>();
  Object.assign(globalThis, {
    getSelection: () => ({ selectAllChildren: (node: { textContent: string }) => (selection = node.textContent), toString: () => selection }),
    document: { addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f) },
  });
  const change = () => [...listeners].forEach((f) => f());
  const lost: string[] = [];
  const copy = (name: string) => copyOrSelect(name, () => ({ textContent: name }) as Node, () => lost.push(name));
  try {
    await copy("one");
    change();
    assert.deepEqual(lost, [], "its own selection keeps it");
    await copy("two");
    assert.deepEqual(lost, ["one"]);
    selection = "something else";
    change();
    assert.deepEqual(lost, ["one", "two"]);
    assert.equal(listeners.size, 0);
  } finally {
    if (saved) Object.defineProperty(globalThis, "navigator", saved);
    delete (globalThis as { getSelection?: unknown }).getSelection;
    delete (globalThis as { document?: unknown }).document;
  }
});

test("example searches use the Product's own names and only filters the engine has", () => {
  const list = examples(product.repositories);
  assert.deepEqual(list.map((e) => e.query.match(/-?(file|lang|repo|sym):/)![0]), ["file:", "lang:", "-repo:", "sym:"]);
  const last = product.repositories.at(-1)!.name;
  assert.ok(list[2].query.includes(`-repo:${last}`));
  for (const e of list) assert.ok(e.why.length > 20, e.query);
  const one = examples([{ ...product.repositories[0], language: "" }]);
  assert.deepEqual(one.map((e) => e.query), ["TODO", "file:README", "sym:config"]);
  const repo = product.repositories[0];
  const odd = examples([{ ...repo, name: "web" }, { ...repo, name: "api.v2" }, { ...repo, name: "my repo" }]);
  assert.ok(odd.some((e) => e.query === "TODO -repo:web"), "only a name that needs no escaping");
  const none = examples([{ ...repo, name: "a.b", language: "" }, { ...repo, name: "c.d", language: "" }]);
  assert.deepEqual(none.map((e) => e.query), ["TODO", "file:README", "sym:config"]);
});

test("no results: the narrowest filter is the one offered for removal", () => {
  assert.deepEqual(likelyCause("retry lang:go sym:Handler file:src"), { filter: "sym:Handler", rest: "retry lang:go file:src" });
  assert.deepEqual(likelyCause("retry -repo:shared file:src"), { filter: "file:src", rest: "retry -repo:shared" });
  assert.equal(likelyCause("retry"), null);
  assert.equal(searchWords("payment retry file:src -repo:test"), "payment retry");
  // Quotes, brackets, backslashes and "or" change what a word means: no guessing.
  for (const query of ["retry file:src/(api|web)", '"file:src" retry', "retry\\.ts file:src", "(retry or wait) file:src", "retry or file:src"]) {
    assert.equal(likelyCause(query), null, query);
    assert.equal(searchWords(query), query);
  }
  assert.equal(searchWords("file:src"), "");
  const html = renderToStaticMarkup(<NoResults query="retry file:src" flags={["case"]} onSearch={() => {}} />);
  assert.match(html, /Search without file:src/);
  assert.match(html, /Search without Match case/);
  assert.match(html, /same file/);
});

const parser = 'Failed to parse query "x" with message: No parse at 5';
const unavailable = "Search is unavailable. Try again.";

test("a search the engine refuses to read is explained beside the box", () => {
  for (const [query, words] of [["retry file:", /after its colon/], ["fork:maybe", /yes, no or only/], ["visibility:x", /public, private or any/], ["x", /quotes/]] as const) {
    const failure = searchFailure(400, parser, query, false);
    assert.equal(failure.bad, true);
    assert.match(failure.error, words);
    assert.doesNotMatch(failure.error, /bracket|Failed to parse/);
  }
});

test("a 502 that may be the pattern or the search engine says both, and claims neither", () => {
  for (const [query, regex, hint] of [["retry(", true, /bracket/], ['"retry', true, /quotation mark/], ["*x", true, /stray/], ["ok", true, /Regex off/], ["x file:src/(", false, /bracket/]] as const) {
    const failure = searchFailure(502, unavailable, query, regex);
    assert.equal(failure.bad, false, query);
    assert.match(failure.error, /Either search is unavailable right now, or/, query);
    assert.match(failure.error, hint, query);
  }
  // Literal words cannot be a bad pattern, and the web app failing to reach Falkon is not one.
  assert.equal(searchFailure(502, unavailable, "retry(", false).error, unavailable);
  assert.equal(searchFailure(502, "Falkon is unavailable. Try again.", "retry(", true).error, "Falkon is unavailable. Try again.");
});

test("typing clears a failed search's message and keeps results", () => {
  const failed = { query: "a", flags: [], error: "no", bad: true };
  assert.equal(afterTyping(failed), null);
  const found = { query: "a", flags: [], result: {} as SearchResponse };
  assert.equal(afterTyping(found), found);
});

test("a search that did not cover everything says so, with matches and without", () => {
  const result = { files: [], fileCount: 0, matchCount: 0, durationMs: 1, isSearchExhaustive: false };
  assert.match(renderToStaticMarkup(<SearchResults result={result} />), /Not everything was searched/);
  assert.match(renderToStaticMarkup(<SearchResults result={{ ...result, matchCount: 3, fileCount: 1 }} />), /3\+ matches[\s\S]*Not everything was searched or shown/);
  assert.doesNotMatch(renderToStaticMarkup(<SearchResults result={{ ...result, isSearchExhaustive: true }} />), /Not everything/);
});

test("a change that was accepted, refused or unanswered each says only what is known", async () => {
  const ok = async () => {};
  const fail = (error: unknown) => async () => Promise.reject(error);
  assert.equal(await changeThenReload("web", ok, ok), "");
  assert.match(await changeThenReload("web", ok, fail(new TypeError("fetch failed"))), /was accepted, but this page could not refresh/);
  assert.match(await changeThenReload("web", fail(new ApiError("Not allowed.", 403)), ok), /web was not changed\. Not allowed\./);
  for (const error of [new ApiError("Falkon is unavailable. Try again.", 502), new TypeError("fetch failed"), new DOMException("late", "TimeoutError")]) {
    const said = await changeThenReload("web", fail(error), () => assert.fail("nothing to reload"));
    assert.match(said, /could not confirm/);
    assert.doesNotMatch(said, /not changed|late|fetch/);
  }
});

test("a delete with no answer does not claim the Product is still there", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => Promise.reject(new TypeError("fetch failed"))) as typeof fetch;
  try {
    const said = await removeProduct("alpha", (async () => {}) as never, () => assert.fail("stays"));
    assert.match(said, /could not confirm/);
    assert.doesNotMatch(said, /was not deleted/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("Settings: grouped, knowledge and agent tools say what they are for, deleting comes last", () => {
  const html = inShell("settings", <SettingsView />);
  const headings = [...html.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => m[1]);
  assert.deepEqual(headings, ["Repositories", "Delete this Product"]); // the other groups arrive with the status
  assert.doesNotMatch(html, /data-variant="default"/);
});

test("the error page keeps the reference and hides the raw text", () => {
  const error = Object.assign(new Error("Cannot read properties of undefined"), { digest: "812345" });
  const html = renderToStaticMarkup(<ErrorPage error={error} retry={() => {}} />);
  assert.doesNotMatch(html, /Cannot read/);
  assert.match(html, /812345/);
  assert.match(html, />Try again</);
  assert.match(html, /href="\/"/);
  assert.doesNotMatch(renderToStaticMarkup(<ErrorPage error={new Error("boom")} retry={() => {}} />), /Reference|boom/);
});

test("not found and sign-in share the calm page with one filled button", () => {
  for (const html of [renderToStaticMarkup(<NotFound />), renderToStaticMarkup(<AccountForm />)]) {
    assert.equal((html.match(/<h1/g) ?? []).length, 1);
    assert.equal((html.match(/data-variant="default"/g) ?? []).length, 1);
    assert.match(html, /<main/);
  }
});

test("the sign-in and not-found pages say what they are in the browser tab", async () => {
  const account = await import("../src/app/account/page");
  const missing = await import("../src/app/not-found");
  assert.equal(account.metadata.title, "Sign in");
  assert.equal(missing.metadata.title, "Page not found");
});

test("an answer the page cannot read, or none at all, is said in plain words", async (t) => {
  const text = (error: unknown) => renderToStaticMarkup(<ErrorState error={error} />);
  t.mock.method(globalThis, "fetch", async () => Response.json({ scenario: "from another version" }));
  const unreadable = await api.status("http://falkon.test/status").catch((error: unknown) => error);
  assert.match(text(unreadable), /different versions/);
  assert.doesNotMatch(text(unreadable), /invalid_value|\[ ?\{/);
  assert.match(text(new TypeError("Failed to fetch")), /could not be reached/);
  assert.match(text(new ApiError("Unknown product.", 404)), /Unknown product\./);
});
