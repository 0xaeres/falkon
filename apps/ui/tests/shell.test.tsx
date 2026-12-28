// The frame: delete with undo, the pages each person can open, and the command menu.
import assert from "node:assert/strict";
import test from "node:test";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { toast, type ToastT } from "sonner";
import { SWRConfig } from "swr";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { createQuestionDeletes, UNDO_MS } from "../src/components/layout/question-deletes";
import { healthLine, named, pages, switchHref } from "../src/components/layout/nav";
import { CommandMenuBody } from "../src/components/layout/shell/command-menu";
import { createDraft } from "../src/components/layout/draft";
import { deleteMessages } from "../src/components/layout/shell/messages";
import { productEventWriter } from "../src/components/layout/use-product-events";
import { RepositoryList } from "../src/features/status/components/repository-list";
import { keys } from "../src/lib/api/client";
import { WorkspaceShell } from "../src/components/layout/workspace-shell";
import { makeStatus, seedProducts } from "./mock-fixtures";

const question = { id: "t1", title: "Where are refunds made?" };
function setup(fail = false) {
  const log: string[] = [];
  const offers: { undo: () => void; commit: () => void }[] = [];
  const deletes = createQuestionDeletes({
    remove: async (p, t) => {
      log.push(`remove ${p}/${t}`);
      if (fail) throw new Error("boom");
    },
    offer: (title, offer) => {
      log.push(`offered ${title}`);
      offers.push(offer);
    },
    failed: (title) => void log.push(`failed ${title}`),
  });
  const page = (pathname: string) => ({
    pathname,
    leave: (href: string) => void log.push(`leave ${href}`),
    refresh: () => void log.push("refresh"),
  });
  const settle = () => new Promise((ok) => setImmediate(ok));
  return { deletes, log, offers, page, settle };
}
const removed = (log: string[]) => log.filter((line) => line.startsWith("remove"));

test("a deleted question leaves the list at once; Undo restores it and sends no request", async () => {
  const s = setup();
  let changes = 0;
  s.deletes.subscribe(() => changes++);
  s.deletes.delete("alpha", question, s.page("/alpha/search"));
  assert.ok(s.deletes.hidden().has("alpha/t1"));
  s.offers[0].undo();
  s.offers[0].commit(); // the message's timer can still fire while it animates away
  await s.settle();
  assert.equal(s.deletes.hidden().size, 0);
  assert.equal(changes, 2);
  assert.deepEqual(removed(s.log), []);
});

test("the message leaving sends exactly one request, and Undo is then too late", async () => {
  const s = setup();
  s.deletes.delete("alpha", question, s.page("/alpha/search"));
  s.deletes.delete("alpha", question, s.page("/alpha/search"));
  assert.equal(s.offers.length, 1);
  assert.deepEqual(removed(s.log), [], "nothing is sent while Undo is offered");
  s.offers[0].commit();
  s.offers[0].commit();
  s.offers[0].undo();
  await s.settle();
  assert.deepEqual(removed(s.log), ["remove alpha/t1"]);
  assert.ok(s.deletes.hidden().has("alpha/t1"));
});

test("a sent delete stays hidden until the list no longer has the row, then is forgotten", async () => {
  const s = setup();
  s.deletes.delete("alpha", question, s.page("/alpha/search"));
  s.deletes.seen("alpha", []); // not sent yet: Undo must still find it hidden
  assert.equal(s.deletes.hidden().size, 1);
  s.offers[0].commit();
  await s.settle();
  s.deletes.seen("alpha", [question]);
  s.deletes.seen("beta", []);
  assert.equal(s.deletes.hidden().size, 1);
  s.deletes.seen("alpha", []);
  assert.equal(s.deletes.hidden().size, 0);
});

test("a failed delete brings the question back and says so", async () => {
  const s = setup(true);
  s.deletes.delete("alpha", question, s.page("/alpha/search"));
  s.offers[0].commit();
  await s.settle();
  assert.equal(s.deletes.hidden().size, 0);
  assert.equal(s.log.at(-1), "failed Where are refunds made?");
});

test("deleting the open question goes to Ask at once; Undo then only restores the row", () => {
  const s = setup();
  s.deletes.delete("alpha", question, s.page("/alpha/chat/t1"));
  assert.equal(s.log[0], "leave /alpha/chat");
  s.offers[0].undo();
  assert.equal(s.log.filter((l) => l.startsWith("leave")).length, 1);
  assert.equal(s.deletes.hidden().size, 0);
});

test("pending deletes are separate, and each goes to the Product it belonged to", async () => {
  const s = setup();
  s.deletes.delete("alpha", question, s.page("/alpha/chat"));
  s.deletes.delete("beta", question, s.page("/beta/chat"));
  for (const offer of s.offers) offer.commit();
  await s.settle();
  assert.deepEqual(removed(s.log), ["remove alpha/t1", "remove beta/t1"]);
});

test("the delete message waits six seconds, and leaving on its own or by hand means delete now", () => {
  const log: string[] = [];
  deleteMessages.offer("Where are refunds made?", { undo: () => log.push("undo"), commit: () => log.push("commit") });
  const shown = toast.getHistory().at(-1) as ToastT;
  assert.equal(shown.duration, UNDO_MS);
  assert.equal(UNDO_MS, 6000);
  shown.onAutoClose!(shown);
  shown.onDismiss!(shown);
  (shown.action as unknown as { onClick: () => void }).onClick();
  assert.deepEqual(log, ["commit", "commit", "undo"]);
});

test("a failed delete's message shortens the title and keeps the instructions whole", () => {
  deleteMessages.failed("How ".repeat(60));
  const text = (toast.getHistory().at(-1) as ToastT).title as string;
  assert.ok(text.length < 200);
  assert.ok(text.includes("…"));
  assert.ok(text.startsWith("Falkon couldn’t confirm")); // the answer may be what was lost
  assert.ok(text.endsWith("Check your connection, then delete it again."));
});

test("switching Products keeps the page", () => {
  assert.equal(switchHref("beta", "/alpha/status"), "/beta/status");
  assert.equal(switchHref("beta", "/alpha/chat/t1"), "/beta/chat");
});

test("testers have Ask, Search and Index health only", () => {
  assert.deepEqual(pages(true).map((p) => p.label), ["Ask", "Search", "Index health"]);
  assert.deepEqual(pages(false).map((p) => p.label), ["Ask", "Search", "Connect an agent", "Index health"]);
});

const router = {} as AppRouterInstance;
test("a tester's sidebar links to three pages and offers no setup", () => {
  const product = seedProducts[0];
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={`/${product.id}/chat`}>
        <SWRConfig value={{ provider: () => new Map() }}>
          <WorkspaceShell beta tester productId={product.id} initialProduct={product}>
            <p />
          </WorkspaceShell>
        </SWRConfig>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  );
  const hrefs = [...html.match(/<aside[\s\S]*?<\/aside>/)![0].matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(hrefs)], ["chat", "search", "status"].map((p) => `/${product.id}/${p}`));
  assert.ok(!/Settings|Connect an agent|Add a Product/.test(html));
  assert.ok(html.includes("Sign out"));
});

const menu = (tester: boolean, text = "") =>
  renderToStaticMarkup(
    <CommandMenuBody
      tester={tester}
      productId="payments-platform"
      products={seedProducts}
      threads={[{ id: "t1", productId: "payments-platform", title: question.title, updatedAt: 1 }]}
      text={text}
      onText={() => {}}
      onAsk={() => {}}
      onGo={() => {}}
    />,
  );
test("the command menu groups pages, recent questions and Products; typed text comes first as a question", () => {
  const html = menu(false);
  for (const heading of ["Go to", "Recent questions", "Products"]) assert.ok(html.includes(heading), heading);
  assert.ok(html.includes(question.title));
  assert.ok(html.includes("Add a Product"));
  assert.ok(!html.includes("Ask “"));
  const typed = menu(false, "retries");
  assert.ok(typed.indexOf("Ask “retries”") > 0);
  assert.ok(typed.indexOf("Ask “retries”") < typed.indexOf("Go to"));
});
test("the command menu shows a tester three pages", () => {
  const html = menu(true);
  assert.ok(html.includes("Index health"));
  assert.ok(!/Settings|Connect an agent|Add a Product/.test(html));
});

test("the health line under the Product name", () => {
  const product = seedProducts[0];
  const at = Date.parse("2026-12-25T10:00:00Z");
  const status = { ...makeStatus(product), sync: "current" as const, build: "idle" as const, scenario: "current" as const, generationAt: at };
  const failed = { ...product, repositories: product.repositories.map((r, i) => ({ ...r, state: i ? ("indexed" as const) : ("failed" as const) })) };
  const reading = { ...product, repositories: product.repositories.map((r, i) => ({ ...r, state: i < 2 ? ("indexed" as const) : ("indexing" as const) })) };
  const line = (p: typeof product, s: Parameters<typeof healthLine>[1]) => healthLine(p, s, at + 6 * 60_000).text;
  assert.equal(line(product, status), "Up to date, 6 min ago");
  assert.equal(line(failed, { ...status, sync: "failed" }), "1 repository needs you");
  assert.equal(line(reading, { ...status, generation: null, build: "building" }), `Reading 2 of ${product.repositories.length} repositories`);
  assert.equal(line(product, { ...status, sync: "failed" }), "Last sync failed");
  assert.equal(line(product, { ...status, scenario: "behind" }), "Behind, 6 min ago");
  assert.equal(line(product, undefined), "Checking the index");
});

function find(node: ReactNode, value: string): { onSelect: () => void } | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, value)).find(Boolean);
  if (!isValidElement<{ value?: string; children?: ReactNode; onSelect: () => void }>(node)) return;
  return node.props.value === value ? node.props : find(node.props.children, value);
}
test("choosing the Ask entry asks exactly the typed text", () => {
  const asked: string[] = [];
  const body = CommandMenuBody({
    tester: false, productId: "a", threads: [], text: "  Where are “retries” set?  ",
    onText: () => {}, onAsk: (question) => asked.push(question), onGo: () => {},
  });
  find(body, "ask")!.onSelect();
  assert.deepEqual(asked, ["Where are “retries” set?"]);
});

test("an asked question is taken once, by its own Product, and then is gone", () => {
  const draft = createDraft();
  const taken: string[] = [];
  draft.put("alpha", "Where are retries set?");
  draft.listen("beta", (text) => taken.push(text))();
  const stop = draft.listen("alpha", (text) => taken.push(text));
  stop();
  draft.listen("alpha", (text) => taken.push(text));
  assert.deepEqual(taken, ["Where are retries set?"]);
  draft.put("alpha", "And timeouts?"); // already on Ask: it arrives without a remount
  assert.deepEqual(taken, ["Where are retries set?", "And timeouts?"]);
});

test("a conversation that cannot take a question leaves it for the new one that replaces it", () => {
  const draft = createDraft();
  const taken: string[] = [];
  const stop = draft.listen("alpha", () => false); // still writing an answer
  draft.put("alpha", "And timeouts?");
  stop();
  draft.listen("alpha", (text) => taken.push(text));
  assert.deepEqual(taken, ["And timeouts?"]);
});

test("the Product is read again only when a status event says something new", () => {
  const calls: unknown[][] = [];
  const write = productEventWriter("p", ((...args: unknown[]) => Promise.resolve(void calls.push(args))) as never);
  const status = makeStatus(seedProducts[0]);
  write("status", status);
  write("status", { ...status });
  write("threads", []);
  write("status", { ...status, progress: status.progress + 1 });
  assert.equal(calls.filter(([key]) => key === keys.product("p")).length, 2);
  assert.equal(calls.filter(([key]) => key === keys.status("p")).length, 3);
});

test("the repositories list offers testers no way to Settings", () => {
  const product = seedProducts[0];
  const status = makeStatus(product);
  const list = (tester: boolean) =>
    renderToStaticMarkup(
      <AppRouterContext.Provider value={router}>
        <PathnameContext.Provider value={`/${product.id}/status`}>
          <SWRConfig value={{ provider: () => new Map() }}>
            <WorkspaceShell tester={tester} productId={product.id} initialProduct={product}>
              <RepositoryList product={product} repositories={product.repositories} status={status} now={Date.now()} />
            </WorkspaceShell>
          </SWRConfig>
        </PathnameContext.Provider>
      </AppRouterContext.Provider>,
    );
  assert.ok(list(false).includes("Manage"));
  assert.ok(!list(true).includes("Manage"));
});

test("a question still without its first answer is not listed under the engine's placeholder name", () => {
  const thread = { id: "t", productId: "p", title: "New thread", updatedAt: 1 };
  assert.equal(named(thread).title, "Unanswered question");
  const asked = { ...thread, title: "How does a refund work?" };
  assert.equal(named(asked), asked);
});
