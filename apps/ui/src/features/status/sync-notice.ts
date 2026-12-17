import type { Status } from "@falkon/contracts";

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
}

export const startSync = (status: Status | undefined): PendingSync => ({ since: syncedSince(status), waitIdle: status?.build === "building" });

/** One status observation: the notice to show (pending is then done), or the pending state to carry on with. */
export function stepSync(p: PendingSync, status: Status | undefined): { pending: PendingSync | null; message: string | null } {
  if (p.waitIdle) {
    if (!status || status.build === "building") return { pending: p, message: null };
    return { pending: { since: Math.max(p.since, syncedSince(status)), waitIdle: false }, message: null };
  }
  const message = syncNotice(status, p.since);
  return { pending: message ? null : p, message };
}

export const POLL_MS = 5000;
export const POLL_MAX = 12;

/** Re-checks while a notice is pending, in case the last change signal was lost; gives up after POLL_MAX ticks. Returns stop. */
export function startPolling(tick: () => void, schedule: (f: () => void, ms: number) => unknown = setTimeout, clear: (t: any) => void = clearTimeout) {
  let n = 0;
  let timer: unknown;
  const arm = () => {
    timer = schedule(() => {
      tick();
      if (++n < POLL_MAX) arm();
    }, POLL_MS);
  };
  arm();
  return () => clear(timer);
}
