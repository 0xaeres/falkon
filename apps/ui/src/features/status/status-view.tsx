"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, RefreshCw } from "lucide-react";
import { useWorkspace } from "@/components/layout/workspace-shell";
import { syncMessages } from "@/components/layout/shell/messages";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/primitives";
import type { Status } from "@falkon/contracts";
import { api } from "@/lib/api/client";
import { generationAge } from "@/lib/format";
import { useMinute } from "./use-minute";
import { oneAtATime, startPolling, startSync, stepSync, type PendingSync } from "./sync-notice";
import { health } from "./health";
import { currentRepositories, REPOSITORY_GAPS } from "./repo-state";
import { Details } from "./components/details";
import { RepositoryList } from "./components/repository-list";
import { StatusSkeleton } from "./components/status-skeleton";

/** `initialStatus` is the server's first-HTML answer; the workspace's live status (SWR, then the event stream) wins once it exists. */
export function StatusView({ initialStatus }: { initialStatus?: Status }) {
  const { product, status: live, tester, statusError, refreshStatus, refresh } = useWorkspace();
  const status = live ?? initialStatus;
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingSync | null>(null); // set by a sync click, cleared once its message shows
  useEffect(() => {
    if (!pending) return;
    const step = stepSync(pending, status);
    if (step.message) syncMessages.done(step.message);
    if (step.pending !== pending) setPending(step.pending);
  }, [pending, status]);
  const waiting = pending !== null;
  // the last change signal can be lost while the stream stays up: look again, a bounded number of times
  // refresh is recreated every render: held in a ref so the effect, and its tick count, restart only when a sync starts or ends
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(
    () => (waiting ? startPolling(() => void refreshRef.current(), undefined, undefined, () => setPending(null)) : undefined),
    [waiting],
  );
  // A failure that shows up later, asked for or not, takes an earlier good result with it.
  const broken = status?.scenario === "failed" || status?.sync === "failed" || status?.build === "failed";
  useEffect(() => {
    if (broken) syncMessages.closeDone();
  }, [broken]);
  // Once an index was on this page, reading without one is reading again.
  const [seen, setSeen] = useState(false);
  if (status?.generation && !seen) setSeen(true);
  const [once] = useState(oneAtATime);
  async function syncNow() {
    syncMessages.close();
    setBusy(true);
    setPending(startSync(status));
    try {
      await api.sync(product.id, { action: "retry" });
      await refresh();
    } catch (error) {
      setPending(null);
      const reason = error instanceof Error ? `${error.message.replace(/ ?Try again\.$/, "")} ` : "";
      syncMessages.failed(`The update did not start. ${reason}Check your connection and that Falkon is running, then try again.`);
    } finally {
      setBusy(false);
    }
  }
  const now = useMinute(); // the sidebar's clock, so both show the same age
  if (statusError && !live) return <ErrorState error={statusError} retry={() => void refreshStatus()} />;
  if (!status) return <StatusSkeleton />;
  const { headline, detail, works, fails, action } = health(product, status, now, tester, seen);
  const retry = action?.kind === "retry";
  const syncing = busy || waiting; // until the result is in, not just until the request returns
  const gaps = status.gaps.filter((gap) => !(gap.title in REPOSITORY_GAPS)); // the rows already say those
  const repositories = currentRepositories(product, status);
  // aria-disabled, not disabled: a disabled button would drop keyboard focus.
  const sync = !tester && (
    <Button
      variant={retry ? "default" : "ghost"}
      aria-disabled={syncing || undefined}
      aria-busy={syncing || undefined}
      onClick={() => {
        if (!syncing) void once(syncNow);
      }}
    >
      {syncing ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
      {syncing ? "Syncing" : retry ? "Try again" : "Sync now"}
    </Button>
  );
  return (
    <div className="mx-auto grid w-full max-w-[45rem] content-start gap-12 px-4 pt-8 pb-24 md:px-6 md:pt-16">
      <header className="grid justify-items-start gap-6">
        <h1 className="sr-only">Index health</h1>
        <div className="grid min-w-0 gap-3">
          <h2 className="display text-2xl leading-tight [overflow-wrap:anywhere] md:text-[2rem]">{headline}</h2>
          <p className="max-w-[60ch] text-base leading-7 text-muted-foreground [overflow-wrap:anywhere]">{detail}</p>
        </div>
        {works && (
          <dl className="grid gap-x-8 gap-y-4 text-[0.9375rem] leading-6 sm:grid-cols-2">
            <div>
              <dt className="font-medium">What still works</dt>
              <dd className="text-muted-foreground [overflow-wrap:anywhere]">{works}</dd>
            </div>
            <div>
              <dt className="font-medium">What doesn’t</dt>
              <dd className="text-muted-foreground [overflow-wrap:anywhere]">{fails}</dd>
            </div>
          </dl>
        )}
        {status.build === "building" && (
          <div className="flex w-full items-center gap-4">
            <span className="text-[0.8125rem] font-medium">Indexing</span>
            <Progress value={status.progress} aria-label="Build progress" className="h-1.5 flex-1" />
            <span className="text-[0.8125rem] text-muted-foreground tabular-nums">{Math.round(status.progress)}%</span>
          </div>
        )}
        {/* The next step. A repair for a stopped sync belongs in this row, beside Try again. */}
        <div className="flex flex-wrap items-center gap-2">
          {action?.kind === "ask" && (
            <Button asChild>
              <Link href={`/${product.id}/chat`}>
                {action.label} <ArrowRight />
              </Link>
            </Button>
          )}
          {action?.kind === "settings" && (
            <Button asChild>
              <Link href={`/${product.id}/settings`}>
                {action.label} <ArrowRight />
              </Link>
            </Button>
          )}
          {sync}
        </div>
      </header>

      <RepositoryList product={product} repositories={repositories} status={status} />

      {gaps.length > 0 && (
        <section aria-labelledby="unseen" className="grid gap-1">
          <h2 id="unseen" className="text-[0.9375rem] font-medium">What Falkon can’t fully see</h2>
          <p className="text-[0.8125rem] text-muted-foreground">This is normal for most codebases. Answers say so when it matters.</p>
          <ul className="divide-y">
            {gaps.map((gap) => (
              <li className="flex gap-4 py-3 text-[0.9375rem]" key={`${gap.title}:${gap.detail}`}>
                <span className="min-w-6 font-medium tabular-nums">{gap.count}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="block">{gap.title}</span>
                  <span className="block text-[0.8125rem] text-muted-foreground">{gap.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Details
        product={product}
        repositories={repositories}
        status={status}
        age={!status.generation ? "None right now" : status.generationAt === null ? "Time not known" : generationAge(status.generationAt, now)}
      />
    </div>
  );
}
