import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SWRConfig } from "swr";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import {
  WorkspaceShell,
  useWorkspace,
} from "../src/components/layout/workspace-shell";
import { keys } from "../src/lib/api/client";
import { ChatView } from "../src/features/chat/chat-view";
import { makeAnswer, makeStatus, seedProducts } from "./mock-fixtures";

const router: AppRouterInstance = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
  bfcacheId: "test",
};
function RouteContent() {
  const { product } = useWorkspace();
  return <p>Rendered route for {product.id}</p>;
}
test("workspace renders route children on the server before SWR fetches", () => {
  const product = seedProducts[0];
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={`/${product.id}/chat`}>
        <SWRConfig value={{ provider: () => new Map() }}>
          <WorkspaceShell productId={product.id} initialProduct={product}>
            <RouteContent />
          </WorkspaceShell>
        </SWRConfig>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  );
  assert.ok(
    html.includes(`Rendered route for ${product.id}`),
    "The server render must include route children, not only the loading skeleton",
  );
});

test("saved conversations render outside the main page navigation", () => {
  const product = seedProducts[0];
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={`/${product.id}/chat/saved`}>
        <SWRConfig
          value={{
            provider: () => new Map(),
            fallback: {
              [keys.threads(product.id)]: [
                {
                  id: "saved",
                  productId: product.id,
                  title: "Saved conversation",
                  updatedAt: Date.now(),
                },
              ],
            },
          }}
        >
          <WorkspaceShell productId={product.id} initialProduct={product}>
            <RouteContent />
          </WorkspaceShell>
        </SWRConfig>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  );
  const navigation = [...html.matchAll(/<nav[^>]*>[\s\S]*?<\/nav>/g)]
    .map((m) => m[0])
    .join("");
  const history = html.match(
    /<section[^>]*aria-label="Recent questions"[^>]*>[\s\S]*?<\/section>/,
  )?.[0];
  assert.ok(navigation);
  assert.ok(navigation.includes("Settings"));
  assert.ok(!navigation.includes("Saved conversation"));
  assert.ok(!navigation.includes("New question"));
  assert.ok(history);
  assert.ok(history.includes("Saved conversation"));
  assert.ok(history.includes("New question"));
  assert.ok(history.includes('aria-current="page"'));
});

test("a saved thread seeds useChat and renders its answers with citations", () => {
  const product = seedProducts[0];
  const answer = makeAnswer(product, "What calls POST /v1/refunds?", "g-0042");
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={`/${product.id}/chat/saved`}>
        <SWRConfig
          value={{
            provider: () => new Map(),
            fallback: {
              [keys.status(product.id)]: makeStatus(product),
              [keys.thread(product.id, "saved")]: {
                id: "saved",
                productId: product.id,
                title: "Saved conversation",
                updatedAt: Date.now(),
                answers: [answer],
              },
            },
          }}
        >
          <WorkspaceShell productId={product.id} initialProduct={product}>
            <ChatView threadId="saved" />
          </WorkspaceShell>
        </SWRConfig>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  );
  assert.ok(html.includes("What calls POST /v1/refunds?"));
  assert.ok(html.includes(`Checked against ${answer.evidence.length} sources`));
  assert.ok(html.includes('aria-label="Read source 1"'));
});

test("sidebar navigation: Ask, Search, Connect an agent, Index health, then Settings, each resolving to a route; no Docs or Account", () => {
  const product = seedProducts[0];
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={`/${product.id}/connect`}>
        <SWRConfig value={{ provider: () => new Map() }}>
          <WorkspaceShell productId={product.id} initialProduct={product}>
            <RouteContent />
          </WorkspaceShell>
        </SWRConfig>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  );
  const nav = [...html.matchAll(/<nav[^>]*>[\s\S]*?<\/nav>/g)]
    .map((m) => m[0])
    .join("");
  const hrefs = [...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(
    hrefs,
    [
      ...["chat", "search", "connect", "status", "settings"].map((n) => `/${product.id}/${n}`),
      "/setup",
    ],
  );
  for (const href of hrefs.slice(0, -1))
    assert.ok(
      existsSync(
        new URL(
          `../src/app/(workspace)/[productId]/${href.split("/")[2]}/page.tsx`,
          import.meta.url,
        ),
      ),
      href,
    );
  assert.ok(!/Docs|Account/.test(nav));
  assert.match(nav, /aria-current="page"[^>]*href="\/[^"]+\/connect"/);
});

test("an empty Ask says how many repositories it reads and that claims link to exact lines, with no generation id", () => {
  const product = seedProducts[0];
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={`/${product.id}/chat/new`}>
        <SWRConfig
          value={{
            provider: () => new Map(),
            fallback: {
              [keys.status(product.id)]: makeStatus(product),
              [keys.thread(product.id, "new")]: {
                id: "new",
                productId: product.id,
                title: "New thread",
                updatedAt: Date.now(),
                answers: [],
              },
            },
          }}
        >
          <WorkspaceShell productId={product.id} initialProduct={product}>
            <ChatView threadId="new" />
          </WorkspaceShell>
        </SWRConfig>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  );
  assert.match(html.replaceAll("<!-- -->", ""), new RegExp(`Reads ${product.repositories.length} repositories`));
  assert.ok(html.includes("Every claim links to the exact line it came from"));
  assert.ok(!html.includes("pinned to"));
});

test("each recent question has a labelled delete button", () => {
  const product = seedProducts[0];
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={`/${product.id}/chat/saved`}>
        <SWRConfig
          value={{
            provider: () => new Map(),
            fallback: {
              [keys.threads(product.id)]: [
                { id: "saved", productId: product.id, title: "Saved conversation", updatedAt: Date.now() },
              ],
            },
          }}
        >
          <WorkspaceShell productId={product.id} initialProduct={product}>
            <RouteContent />
          </WorkspaceShell>
        </SWRConfig>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  );
  assert.ok(html.includes('aria-label="Delete question: Saved conversation"'));
});
