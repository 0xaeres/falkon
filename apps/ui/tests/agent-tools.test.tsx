import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SWRConfig } from "swr";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import type { Status } from "@falkon/contracts";
import { WorkspaceShell } from "../src/components/layout/workspace-shell";
import { SettingsView } from "../src/features/status/settings-view";
import { StatusView } from "../src/features/status/status-view";
import {
  agentToolsNote,
  saveAgentTools,
  usageLine,
} from "../src/features/status/agent-tools";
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
const product = seedProducts[0];
const usage = {
  day: "2026-11-10",
  inputTokens: 1000,
  outputTokens: 200,
  cachedInputTokens: 0,
  calls: 3,
  dailyTokens: 2_000_000,
};
const status: Status = {
  productId: product.id,
  verdict: "Current",
  sentence: "",
  generation: "g-1",
  generationAt: currentMinute() - 60_000,
  nextGeneration: null,
  build: "idle",
  stage: 4,
  progress: 100,
  sync: "current",
  gaps: [],
  scenario: "current",
  agentTools: { off: false, operator: true, model: true },
  usage,
};
const render = (page: "settings" | "status", s: Status) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={`/${product.id}/${page}`}>
        <SWRConfig
          value={{
            provider: () => new Map(),
            fallback: { [keys.status(product.id)]: s },
          }}
        >
          <WorkspaceShell productId={product.id} initialProduct={product}>
            {page === "settings" ? <SettingsView /> : <StatusView />}
          </WorkspaceShell>
        </SWRConfig>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  );
const main = (html: string) => html.match(/<main[\s\S]*<\/main>/)![0];

test("settings: an Agent tools switch, a real button on touch, checked when the Product follows the flag", () => {
  const html = main(render("settings", status));
  assert.match(html, /Agent tools/);
  assert.match(html, /<button[^>]*role="switch"[^>]*aria-checked="true"/);
  assert.doesNotMatch(html, /Off at the operator level|No model configured/);
});

test("settings: switched off for the Product, the switch is unchecked", () => {
  const html = main(
    render("settings", {
      ...status,
      agentTools: { off: true, operator: true, model: true },
    }),
  );
  assert.match(html, /role="switch"[^>]*aria-checked="false"/);
});

test("settings: operator flag off or no model is said in a line, and the stored switch still shows", () => {
  const flagOff = main(
    render("settings", {
      ...status,
      agentTools: { off: true, operator: false, model: true },
    }),
  );
  assert.match(flagOff, /Off at the operator level/);
  assert.match(flagOff, /aria-checked="false"/);
  const noModel = main(
    render("settings", {
      ...status,
      agentTools: { off: false, operator: true, model: false },
    }),
  );
  assert.match(noModel, /No model configured/);
});

test("settings: no card when the api sent no setting (mock path)", () => {
  const { agentTools: _, ...bare } = status;
  assert.doesNotMatch(main(render("settings", bare)), /Agent tools/);
});

test("status page: today's usage against the daily cap", () => {
  assert.match(
    main(render("status", status)),
    /1,200 of 2,000,000 tokens \(0%\), 3 calls today \(UTC\)/,
  );
  const { usage: _, ...bare } = status;
  assert.doesNotMatch(main(render("status", bare)), /tokens/);
});

test("usageLine and agentToolsNote: wording and edges", () => {
  assert.equal(
    usageLine({ ...usage, inputTokens: 1_500_000, outputTokens: 0, calls: 1 }),
    "1,500,000 of 2,000,000 tokens (75%), 1 call today (UTC)",
  );
  assert.equal(usageLine(undefined), null);
  assert.equal(agentToolsNote(undefined), null);
});

test("saveAgentTools: sends false to turn off and null to clear, then refreshes", async () => {
  const sent: unknown[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push([url, init.method, init.body]);
    return Response.json(status);
  }) as typeof fetch;
  let refreshed = 0;
  try {
    assert.equal(await saveAgentTools("alpha", true, async () => refreshed++), "");
    assert.equal(await saveAgentTools("alpha", false, async () => refreshed++), "");
  } finally {
    globalThis.fetch = realFetch;
  }
  const url = `${keys.product("alpha")}/agent-tools`;
  assert.deepEqual(sent, [
    [url, "PATCH", '{"agentTools":false}'],
    [url, "PATCH", '{"agentTools":null}'],
  ]);
  assert.equal(refreshed, 2);
});

test("saveAgentTools: a Product deleted meanwhile answers its 404 text, no throw, no refresh", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json({ error: "Product not found." }, { status: 404 })) as typeof fetch;
  let refreshed = false;
  try {
    const error = await saveAgentTools("alpha", true, async () => void (refreshed = true));
    assert.equal(error, "Product not found.");
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(refreshed, false);
});
