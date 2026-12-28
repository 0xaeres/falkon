import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SWRConfig } from "swr";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import type { Product, Repository, Status } from "@falkon/contracts";
import { healthLine } from "../src/components/layout/nav";
import { WorkspaceShell } from "../src/components/layout/workspace-shell";
import { StatusView } from "../src/features/status/status-view";
import { repoState } from "../src/features/status/repo-state";
import { keys } from "../src/lib/api/client";
import { currentMinute } from "../src/features/status/use-minute";
import { seedProducts } from "./mock-fixtures";

const router: AppRouterInstance = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
  bfcacheId: "test",
};
const base: Status = {
  productId: "payments-platform",
  verdict: "Current",
  sentence: "Answers use g-1 from the latest revision.",
  generation: "g-1",
  generationAt: currentMinute() - 6 * 60_000,
  nextGeneration: null,
  build: "idle",
  stage: 4,
  progress: 100,
  sync: "current",
  gaps: [],
  scenario: "current",
};
const render = (status: Status, product: Product = seedProducts[0], tester = false) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={`/${product.id}/status`}>
        <SWRConfig
          value={{
            provider: () => new Map(),
            fallback: { [keys.status(product.id)]: status },
          }}
        >
          <WorkspaceShell tester={tester} productId={product.id} initialProduct={product}>
            <StatusView />
          </WorkspaceShell>
        </SWRConfig>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  );
const main = (html: string) => html.match(/<main[\s\S]*<\/main>/)![0];

test("current Product: one sentence with the age, Ask as the next step, a quiet Sync now, the repositories", () => {
  const html = main(render({ ...base, knowledge: { state: "ready" } }));
  assert.match(html, /<h1[^>]*>Index health<\/h1>/);
  assert.match(html, /<h2[^>]*>Answers are up to date<\/h2>/);
  // The generation id means nothing to a person: only its age shows.
  assert.ok(!html.includes("g-1"));
  assert.match(html, /6 min ago/);
  assert.match(html, /<a[^>]*data-variant="default"[^>]*href="\/payments-platform\/chat">Ask a question/);
  assert.match(html, /<button[^>]*data-variant="ghost"[^>]*>(?:<svg.*?<\/svg>)?Sync now</);
  for (const repo of seedProducts[0].repositories)
    for (const fact of [repo.name, repo.organization, repo.branch, repo.id])
      assert.ok(html.includes(fact), fact);
  assert.match(html, /Knowledge base<\/dt>[\s\S]*?Ready/);
  assert.match(html, /<details[^>]*><summary/);
  assert.doesNotMatch(html, /<details[^>]*\sopen/);
  for (const gone of ["<table", 'role="progressbar"', "can’t fully see", "Search code", "Connect an agent"])
    assert.ok(!html.includes(gone), gone);
});

test("every fact the old page showed is still on the page", () => {
  const product = seedProducts[0];
  const status: Status = {
    ...base,
    verdict: "Needs attention",
    scenario: "failed",
    sync: "failed",
    build: "building",
    progress: 25,
    nextGeneration: "g-2",
    knowledge: { state: "failed", detail: "Last scan failed" },
    usage: { day: "2026-12-25", inputTokens: 1000, outputTokens: 200, cachedInputTokens: 0, calls: 3, dailyTokens: 2000 },
    gaps: [{ count: 7, title: "Something else", detail: "h/o/elsewhere" }],
  };
  const html = main(render(status, product));
  for (const fact of [
    "Needs attention", // the engine's verdict
    "Last indexed", "Next index building",
    "indexed",
    "Code host", product.host, "GitHub",
    "Sync", "Failed",
    "Build", "25% complete",
    "Knowledge base", "Last scan failed",
    "Model usage today", "1,200 of 2,000 tokens (60%), 3 calls today (UTC)",
    "Something else", "h/o/elsewhere", ">7<",
    "Manage", `/${product.id}/settings`,
  ])
    assert.ok(html.includes(fact), fact);
  for (const repo of product.repositories)
    for (const fact of [repo.revision, repo.language])
      assert.ok(html.includes(fact), fact);
  assert.match(html, /updated (\d+ \w+ ago|just now|yesterday)/);
});

test("indexing shows each repository and the one real percentage; a failure adds what stopped and Try again", () => {
  const building = render({ ...base, build: "building", progress: 25, scenario: "updating" });
  assert.equal((building.match(/role="progressbar"/g) ?? []).length, 1);
  assert.match(building, />25%</);
  const failed = main(render({
    ...base,
    scenario: "failed",
    sync: "failed",
    gaps: [{ count: 1, title: "Repository failed to sync", detail: seedProducts[0].repositories[1].id }],
  }));
  // A failure is not a normal reading gap: the row says it, and Details keeps the engine's words.
  assert.doesNotMatch(failed, /can’t fully see|normal for most/);
  assert.match(failed.slice(failed.indexOf("<details")), /Repository failed to sync/);
  assert.match(failed, />Update failed</);
  assert.match(failed, /What still works/);
  assert.match(failed, /<button[^>]*data-variant="default"[^>]*>(?:<svg.*?<\/svg>)?Try again</);
  assert.equal((failed.match(/data-variant="default"/g) ?? []).length, 1);
});

test("a tester has no Sync, Try again, Manage or Connect link", () => {
  for (const status of [base, { ...base, scenario: "failed", sync: "failed" } as Status]) {
    const html = main(render(status, seedProducts[0], true));
    assert.doesNotMatch(html, />Sync now<|>Try again<|>Manage|\/settings"|\/connect"/);
  }
});

test("repoState: each typed state maps to its label; an absent state is derived", () => {
  const repo = seedProducts[0].repositories[0];
  const label = (state: Repository["state"], status: Status = base) =>
    repoState({ ...repo, state }, status);
  assert.deepEqual(label("pending"), { label: "Pending", tone: "" });
  assert.deepEqual(label("indexing"), { label: "Indexing", tone: "blue" });
  assert.deepEqual(label("indexed"), { label: "Indexed", tone: "green" });
  assert.deepEqual(label("failed"), { label: "Failed", tone: "red" });
  assert.deepEqual(label("skipped"), { label: "Skipped", tone: "" });
  assert.equal(label(undefined).label, "Indexed");
  assert.equal(
    repoState({ ...repo, state: undefined, revision: "" }, base).label,
    "Pending",
  );
  assert.equal(
    label(undefined, {
      ...base,
      gaps: [{ count: 1, title: "x", detail: repo.id }],
    }).label,
    "Failed",
  );
  const html = render(base, {
    ...seedProducts[0],
    repositories: [{ ...repo, state: "skipped" }],
  });
  assert.match(html, />Skipped</);
});

test("the status page shows the age from generationAt: null shows nothing, a future time reads just now", () => {
  const p = (generationAt: number | null) => main(render({ ...base, generationAt })).match(/<\/h2><p[^>]*>.*?<\/p>/)![0];
  assert.match(p(currentMinute() - 6 * 60_000), /read all \d+ repositories, most recently 6 min ago/);
  assert.match(p(currentMinute() + 3_600_000), /just now/);
  assert.doesNotMatch(p(null), /ago|just now/);
});

test("the page and the sidebar read one clock", () => {
  // Seconds into the minute, the clock and the minute tick are a minute apart for this index.
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-25T10:00:50Z") });
  try {
    const status = { ...base, generationAt: Date.parse("2026-12-25T09:46:30Z") };
    const age = healthLine(seedProducts[0], status, currentMinute()).text.split(", ")[1];
    const html = main(render(status));
    assert.ok(html.includes(`most recently ${age}`), age);
    assert.match(html, new RegExp(`Last indexed</dt><dd[^>]*>${age}<`));
  } finally {
    mock.timers.reset();
  }
});

test("Details: an index of unknown time says so, and each revision names its organisation and branch", () => {
  const html = main(render({ ...base, generationAt: null }));
  const details = html.slice(html.indexOf("<details"));
  assert.match(details, /Last indexed<\/dt><dd[^>]*>Time not known</);
  const revisions = details.slice(details.indexOf("Revisions read"));
  for (const repo of seedProducts[0].repositories)
    for (const fact of [repo.organization, repo.branch, repo.revision])
      assert.ok(revisions.includes(fact), fact);
});

test("only real reading gaps are called normal", () => {
  const html = main(render({ ...base, gaps: [{ count: 212, title: "Files with text evidence only", detail: "HCL" }] }));
  assert.match(html, /can’t fully see[\s\S]*normal for most[\s\S]*212[\s\S]*HCL/);
});

test("a failed sync offers to replace the access token, and only one of the two buttons is the warm one", () => {
  const failed = (name?: number) => ({
    ...base,
    scenario: "failed",
    sync: "failed",
    gaps: name === undefined ? [] : [{ count: 1, title: "Repository failed to sync", detail: seedProducts[0].repositories[name].id }],
  }) as Status;
  const button = (html: string, label: string) => html.match(new RegExp(`<button[^>]*data-variant="(\\w+)"[^>]*>(?:<svg(?:(?!</svg>).)*</svg>)?${label}<`))?.[1];
  const all = main(render(failed()));
  assert.equal(button(all, "Replace access token"), "default");
  assert.equal(button(all, "Try again"), "ghost");
  const one = main(render(failed(1)));
  assert.equal(button(one, "Replace access token"), "ghost");
  assert.equal(button(one, "Try again"), "default");
  // The dialog, and with it the token field, is not in the page until asked for.
  assert.doesNotMatch(all + one, /type="password"/);
  for (const html of [
    render(base),
    render(failed(), seedProducts[0], true),
    render(failed(1), seedProducts[0], true),
    render(failed(), { ...seedProducts[0], provider: "git" }),
    render(failed(), { ...seedProducts[0], connectionId: undefined }),
  ])
    assert.doesNotMatch(html, /Replace access token/);
});

test("ages are counted from when the server drew the page, so the browser draws the same words", () => {
  // An hour boundary passes between the server's clock and the browser's: both must say what the server said.
  const renderedAt = Date.parse("2026-01-01T12:00:00Z");
  const repositories = [{ ...seedProducts[0].repositories[0], updated: new Date(renderedAt - 59 * 60_000).toISOString() }];
  const product = { ...seedProducts[0], repositories };
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={`/${product.id}/status`}>
        <SWRConfig value={{ provider: () => new Map() }}>
          <WorkspaceShell productId={product.id} initialProduct={product}>
            <StatusView initialStatus={{ ...base, generationAt: renderedAt - 6 * 60_000 }} renderedAt={renderedAt} />
          </WorkspaceShell>
        </SWRConfig>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  );
  assert.match(main(html), /updated 59 min ago/);
  assert.match(main(html), /6 min ago/);
});
