import type { Status } from "@falkon/contracts";

/** `since` is the newest finished-sync time (epoch ms, 0 for none) the page had when "Sync now" was clicked: comparing server times avoids client clock skew. */
export const syncedSince = (status: Status | undefined) => status?.lastSync?.at ?? 0;

/** The one message to show for a "Sync now" asked at `since`, or null while the sync is still running, failed, or has not finished. */
export function syncNotice(status: Status | undefined, since: number | null): string | null {
  const last = status?.lastSync;
  if (since === null || !status || !last || status.build === "building" || status.scenario === "failed" || last.at <= since) return null;
  return last.outcome === "unchanged" ? "Already up to date. No new commits to index." : "Sync finished. Index updated.";
}
