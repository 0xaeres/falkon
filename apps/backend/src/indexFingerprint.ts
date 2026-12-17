import { createHash } from "node:crypto";

/** Bump when anything outside the inputs below changes what zoekt-git-index produces. */
export const INDEX_INPUT_VERSION = "1";

export interface FingerprintInputs {
  /** Picked revision to its sha; null when the ref no longer resolves. */
  revisions: Record<string, string | null>;
  head: string | null;
  settings: { maxFileSize: number; maxTrigramCount: number; alwaysIndex: string };
  repo: { name: string; displayName?: string | null; webUrl?: string | null; isFork: boolean; isArchived: boolean; isPublic: boolean };
}

/** Hash of everything the shards are built from; equal after a fetch means indexing would change nothing. */
export function indexFingerprint(i: FingerprintInputs): string {
  const revisions = Object.entries(i.revisions)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([r, sha]) => [r, sha === null ? { missing: true } : sha]);
  return createHash("sha256")
    .update(JSON.stringify([INDEX_INPUT_VERSION, revisions, i.head, i.settings.maxFileSize, i.settings.maxTrigramCount, i.settings.alwaysIndex, i.repo.name, i.repo.displayName ?? null, i.repo.webUrl ?? null, i.repo.isFork, i.repo.isArchived, i.repo.isPublic]))
    .digest("hex");
}

/** Skip zoekt only when nothing changed and the complete shard set on disk is the size the last successful index wrote. A job nulls both stored values when it starts, so an interrupted or failed run never matches. */
export const shouldSkipIndex = (a: { stored: string | null; current: string; shardCount: number; storedShardCount: number | null }) =>
  a.stored !== null && a.stored === a.current && a.shardCount > 0 && a.shardCount === a.storedShardCount;
