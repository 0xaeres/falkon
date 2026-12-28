import type { Status } from "@falkon/contracts";
import { ApiError } from "@/lib/api/client";

/** `since` is the newest finished-sync time (epoch ms, 0 for none) the page had when "Sync now" was clicked: comparing server times avoids client clock skew. */
export const syncedSince = (status: Status | undefined) => status?.lastSync?.at ?? 0;

/** The one message to show for a "Sync now" asked at `since`, or null while the sync is still running, failed, or has not finished. */
export function syncNotice(status: Status | undefined, since: number | null): string | null {
  const last = status?.lastSync;
  if (since === null || !status || !last || status.build === "building" || status.scenario === "failed" || last.at <= since) return null;
  return last.outcome === "unchanged" ? "Already up to date. No new commits to index." : "Sync finished. Index updated.";
}

/** A "Sync now" waiting for its notice. `waitIdle`: clicked during a build, whose own finish must not notify. */
export interface PendingSync {
  since: number;
  waitIdle: boolean;
  /** The failure already there, or "": only a new one ends the wait. */
  failure: string;
}

const failureOf = (status: Status) =>
  status.scenario === "failed" || status.sync === "failed" || status.build === "failed"
    ? JSON.stringify(status.gaps.filter((gap) => gap.title === "Repository failed to sync"))
    : "";

export const startSync = (status: Status | undefined): PendingSync => ({ since: syncedSince(status), waitIdle: status?.build === "building", failure: status ? failureOf(status) : "" });

/** One status observation: the notice to show, or the pending state to carry on with. No pending means the wait is over: a result or a new failure. */
export function stepSync(p: PendingSync, status: Status | undefined): { pending: PendingSync | null; message: string | null } {
  if (status) {
    const failure = failureOf(status);
    if (failure && failure !== p.failure) return { pending: null, message: null };
    if (!failure && p.failure) p = { ...p, failure: "" };
  }
  if (p.waitIdle) {
    if (!status || status.build === "building") return { pending: p, message: null };
    return { pending: { ...p, since: Math.max(p.since, syncedSince(status)), waitIdle: false }, message: null };
  }
  const message = syncNotice(status, p.since);
  return { pending: message ? null : p, message };
}

export const POLL_MS = 5000;
export const POLL_MAX = 12;

/** Re-checks while a notice is pending, in case the last change signal was lost; gives up after POLL_MAX ticks, and says so one interval later. Returns stop. */
export function startPolling(tick: () => void, schedule: (f: () => void, ms: number) => unknown = setTimeout, clear: (t: any) => void = clearTimeout, giveUp?: () => void) {
  let n = 0;
  let timer: unknown;
  const arm = () => {
    timer = schedule(() => {
      if (n === POLL_MAX) return giveUp?.();
      tick();
      if (++n < POLL_MAX || giveUp) arm();
    }, POLL_MS);
  };
  arm();
  return () => clear(timer);
}

/** A guard that ignores calls made while one is still running: two quick clicks start one sync. */
export function oneAtATime() {
  let running = false;
  return async (run: () => Promise<void>) => {
    if (running) return;
    running = true;
    try {
      await run();
    } finally {
      running = false;
    }
  };
}

/** Only a 4xx proves that nothing started: after a lost answer or a 5xx a sync may be on its way. */
export const refused = (error: unknown) => error instanceof ApiError && error.status >= 400 && error.status < 500;

/**
 * Whether a sync asked for since `since` shows: its request is still queued, repositories are being read on a healthy
 * connection, or a newer finish is there. A sync the worker has claimed but not yet marked shows nowhere.
 */
export const syncStarted = (status: Status, queuedAt: number | null, since: number) =>
  queuedAt !== null || (status.build === "building" && status.sync !== "failed") || syncedSince(status) > since;

/** The page's visits. Every way of leaving (route change, Product switch, Back) ends one, and late answers check it. */
export function visits() {
  let n = 0;
  return {
    leave: () => void n++,
    /** Says later whether the visit it was taken in is still on. */
    mark() {
      const at = n;
      return () => at === n;
    },
  };
}

/** Runs "Sync now" and says what became of a failed request, unless the page it was asked on has been left. */
export async function reportSync(run: () => Promise<void>, here: () => boolean, say: (text: string) => void) {
  try {
    await run();
  } catch (error) {
    if (!here()) return;
    if (!refused(error))
      return say("Falkon could not confirm that the update started. Check your connection and that Falkon is running. This page keeps showing the current state.");
    const reason = `${(error as Error).message.replace(/ ?Try again\.$/, "")} `;
    say(`The update did not start. ${reason}Check your connection and that Falkon is running, then try again.`);
  }
}
