"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { Menu } from "lucide-react";
import { api, keys } from "@/lib/api/client";
import type { Product, Status, ThreadSummary } from "@falkon/contracts";
import { Button } from "../ui/button";
import { Mark } from "../ui/brand";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "../ui/sheet";
import { ErrorState, LoadingMark } from "../ui/primitives";
import { useProductEvents, visibleStatusError } from "./use-product-events";
import { ReconnectingNotice } from "./reconnecting-notice";
import { draft } from "./draft";
import { createQuestionDeletes } from "./question-deletes";
import { currentPage, switchHref } from "./nav";
import { BetaNoticeDialog } from "./shell/beta-notice-dialog";
import { CommandMenuBody } from "./shell/command-menu";
import { deleteMessages, showError } from "./shell/messages";
import { ProductSwitcher } from "./shell/product-switcher";
import { RecentQuestions } from "./shell/recent-questions";
import { Sidebar } from "./shell/sidebar";

// One for the whole tab: a pending delete outlasts the Product it was made in.
const deletes = createQuestionDeletes({ remove: api.removeThread, ...deleteMessages });

type Workspace = {
  tester?: boolean;
  product: Product;
  status?: Status;
  threads: ThreadSummary[];
  refresh: () => Promise<unknown>;
  statusError: unknown;
  refreshStatus: () => Promise<unknown>;
};
const WorkspaceContext = createContext<Workspace | null>(null);
export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("Workspace context is required.");
  return context;
}

export function WorkspaceShell({
  productId,
  initialProduct,
  beta = false,
  tester = false,
  noticePending = false,
  children,
}: {
  productId: string;
  initialProduct: Product;
  beta?: boolean;
  tester?: boolean;
  noticePending?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const {
    data: product,
    error,
    mutate: refreshProduct,
  } = useSWR(keys.product(productId), api.product, {
    fallbackData: initialProduct,
  });
  const { data: products } = useSWR(keys.products, api.products);
  const {
    data: status,
    error: statusError,
    mutate: refreshStatus,
  } = useSWR(keys.status(productId), api.status); // loaded once; the event stream below keeps it and the threads current
  const { reconnecting } = useProductEvents(productId);
  const {
    data: threads,
    error: threadsError,
    mutate: refreshThreads,
  } = useSWR(keys.threads(productId), api.threads);
  const [drawer, setDrawer] = useState(false);
  const [menu, setMenu] = useState(false);
  const [text, setText] = useState("");
  // Neither the sheet nor the command menu has a Radix trigger, so each hands focus back itself.
  const menuButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [asked, setAsked] = useState(false); // focus belongs to the question box, not to the menu's button
  const [creating, setCreating] = useState(false);
  const hidden = useSyncExternalStore(deletes.subscribe, deletes.hidden, deletes.hidden);
  const shown = threads?.filter((thread) => !hidden.has(`${productId}/${thread.id}`));
  const page = currentPage(pathname);
  useEffect(() => {
    if (threads) deletes.seen(productId, threads);
  }, [productId, threads, hidden]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      setMenu((open) => {
        // Never over another dialog, such as the beta notice.
        if (!open && document.querySelector('[role="dialog"]')) return open;
        if (!open) opener.current = document.activeElement as HTMLElement | null;
        setText("");
        setAsked(false);
        return !open;
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  async function newThread() {
    setCreating(true);
    try {
      const thread = await api.newThread(productId);
      await mutate(keys.threads(productId));
      setDrawer(false);
      router.push(`/${productId}/chat/${thread.id}`);
    } catch (error) {
      showError(error instanceof Error ? error.message : "Couldn’t start a new question. Try again.");
    } finally {
      setCreating(false);
    }
  }
  function deleteQuestion(thread: ThreadSummary) {
    // The sheet would block the message's Undo.
    setDrawer(false);
    deletes.delete(productId, thread, {
      pathname,
      leave: router.push,
      refresh: () => void mutate(keys.threads(productId)),
    });
  }
  function openMenu(from: HTMLElement) {
    // From the phone's sheet the button goes away with it: the menu button is what is left.
    opener.current = drawer ? menuButton.current : from;
    setDrawer(false);
    setText("");
    setAsked(false);
    setMenu(true);
  }
  if (error)
    return <ErrorState error={error} retry={() => void refreshProduct()} />;
  if (!product) return <LoadingMark />;
  const context: Workspace = {
    tester,
    product,
    status,
    threads: shown ?? [],
    statusError: visibleStatusError(status, statusError),
    refreshStatus,
    refresh: async () => {
      await Promise.all([
        refreshProduct(),
        refreshStatus(),
        mutate(keys.products),
        mutate(keys.threads(productId)),
      ]);
    },
  };
  const sidebar = () => (
    <Sidebar
      productId={productId}
      pathname={pathname}
      tester={tester}
      beta={beta}
      onFind={openMenu}
      onNavigate={() => setDrawer(false)}
      onSignOutFailed={() => showError("Sign-out failed. Try again.")}
      recent={
        <RecentQuestions
          productId={productId}
          productName={product.name}
          pathname={pathname}
          threads={shown}
          threadsError={threadsError}
          refreshThreads={refreshThreads}
          creating={creating}
          onNew={() => void newThread()}
          onNavigate={() => setDrawer(false)}
          onDelete={deleteQuestion}
        />
      }
      switcher={
        <ProductSwitcher
          productId={productId}
          product={product}
          products={products}
          status={status}
          pathname={pathname}
          tester={tester}
          onNavigate={() => setDrawer(false)}
        />
      }
    />
  );

  return (
    <WorkspaceContext.Provider value={context}>
      {noticePending && <BetaNoticeDialog />}
      <div className="flex h-dvh overflow-hidden">
        <aside className="hidden w-64 shrink-0 border-r border-sidebar-border bg-sidebar md:block">
          {sidebar()}
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b border-sidebar-border bg-sidebar pr-1.5 pl-2 md:hidden">
            <Link
              href={`/${productId}/chat`}
              aria-label="Falkon, go to Ask"
              className="grid size-11 place-items-center rounded-lg text-foreground"
            >
              <Mark />
            </Link>
            <span className="flex-1 truncate text-sm font-medium">{page.label}</span>
            <Button
              ref={menuButton}
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label="Open menu"
              onClick={() => setDrawer(true)}
            >
              <Menu className="size-5" />
            </Button>
          </header>
          <main id="main" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
            {reconnecting && status && <ReconnectingNotice />}
            {/* Keyed by page, so only a change of page fades; moving between questions does not. */}
            <div key={page.segment} className="flex min-h-0 flex-1 flex-col animate-in fade-in-0 duration-150 motion-reduce:animate-none">
              {children}
            </div>
          </main>
        </div>
      </div>
      <Sheet open={drawer} onOpenChange={setDrawer}>
        <SheetContent
          side="left"
          showCloseButton={false}
          className="w-[300px] gap-0 bg-sidebar p-0 sm:max-w-[300px]"
          onOpenAutoFocus={(event) => {
            // The panel itself, not the first link: opening by touch draws no focus ring.
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // Not when the command menu takes over: focus is already in it.
            if (!document.querySelector('[role="dialog"] [cmdk-input]')) menuButton.current?.focus();
          }}
        >
          <SheetTitle className="sr-only">Menu</SheetTitle>
          <SheetDescription className="sr-only">
            Open a page or a recent question, or switch Product.
          </SheetDescription>
          {drawer && sidebar()}
        </SheetContent>
      </Sheet>
      <Dialog open={menu} onOpenChange={setMenu}>
        <DialogContent
          showCloseButton={false}
          className="top-[12vh] translate-y-0 gap-0 overflow-hidden p-0 sm:top-[18vh] sm:max-w-xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!asked) opener.current?.focus();
          }}
        >
          <DialogTitle className="sr-only">Find or ask</DialogTitle>
          <DialogDescription className="sr-only">Ask a question or go to a page.</DialogDescription>
          <CommandMenuBody
            tester={tester}
            productId={productId}
            products={products}
            threads={shown ?? []}
            text={text}
            onText={setText}
            onAsk={(question) => {
              draft.put(productId, question);
              setAsked(true);
              setMenu(false);
              router.push(`/${productId}/chat`);
            }}
            onGo={(to) => {
              setMenu(false);
              router.push("href" in to ? to.href : switchHref(to.productId, pathname));
            }}
          />
        </DialogContent>
      </Dialog>
    </WorkspaceContext.Provider>
  );
}
