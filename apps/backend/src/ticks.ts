/**
 * The bodies of the 30-second knowledge base and pull request sync ticks. The database and queues are arguments because
 * index.ts runs on import and cannot be tested.
 */
import { RepoKind, RepoStatus, ScanStatus, type PrismaClient } from "@falkon/db";
import type { KnowledgeBaseConfig, Settings, SyncState } from "@falkon/shared";
import { discussionConnection, planDiscussionSync } from "./discussionSchedule";
import { kbSelected } from "./kb/scan";

const narrowState = <T extends { status: string; access: string }>(s: T) => ({ ...s, status: s.status as SyncState["status"], access: s.access as SyncState["access"] });

/** Enqueues the repositories due for a live sync, a bounded number per tick, oldest run first. */
export async function discussionTick(
  db: Pick<PrismaClient, "connection" | "repo" | "discussionSyncState">,
  settings: Pick<Settings, "discussionSyncIntervalMs" | "discussionReconcileIntervalMs">,
  enqueue: (data: { repoId: number; reconcile: boolean }, jobId: string) => Promise<unknown>,
) {
  const enabled = (await db.connection.findMany({ select: { id: true, config: true } })).filter((c) => discussionConnection([c])).map((c) => c.id);
  if (!enabled.length) return;
  const repos = await db.repo.findMany({
    where: { kind: RepoKind.CODE, status: RepoStatus.INDEXED, headCommit: { not: null }, connections: { some: { connectionId: { in: enabled } } } },
    select: { id: true, headCommit: true, connections: { select: { connection: { select: { config: true } } } } },
  });
  const states = new Map((await db.discussionSyncState.findMany({ where: { repoId: { in: repos.map((r) => r.id) } }, select: { repoId: true, status: true, lastRunAt: true, waitUntil: true, access: true, reconciledAt: true } })).map((s) => [s.repoId, s]));
  const jobs = planDiscussionSync(
    repos.map((r) => ({ id: r.id, indexed: true, headCommit: r.headCommit, connections: r.connections.map((c) => c.connection), state: states.get(r.id) && narrowState(states.get(r.id)!) })),
    { now: new Date(), intervalMs: settings.discussionSyncIntervalMs, reconcileMs: settings.discussionReconcileIntervalMs, snapshot: false },
  );
  for (const j of jobs) await enqueue({ repoId: j.repoId, reconcile: j.reconcile }, j.jobId);
}

/** Schedules due scans; requests are taken by `claimRequests` (from `scheduleTick`). */
export async function kbTick(
  db: Pick<PrismaClient, "repo" | "knowledgeScan">,
  kbCfg: KnowledgeBaseConfig,
  modelReady: () => boolean,
  enqueueIndex: (repoId: number) => Promise<unknown>,
  enqueueScan: (repoId: number, jobId: string) => Promise<unknown>,
) {
  const now = Date.now();
  // knowledge repos whose new commits were never indexed (e.g. a crash between a scan and its hand-off)
  for (const k of await db.repo.findMany({ where: { kind: RepoKind.KNOWLEDGE, status: RepoStatus.PENDING } })) {
    await enqueueIndex(k.id);
  }
  // a disabled knowledge base never logs the no-model line
  if (!kbCfg.enabled || !modelReady()) return;
  const candidates = await db.repo.findMany({
    where: {
      kind: RepoKind.CODE,
      status: RepoStatus.INDEXED,
      headCommit: { not: null },
      kbRequest: null, // a request held back (no model yet, delete behind a running scan) waits as before
      OR: [{ kbScannedCommit: null }, { kbScannedCommit: { not: { equals: db.repo.fields.headCommit } } }],
    },
    select: { id: true, name: true, kind: true, kbExcluded: true, headCommit: true },
  });
  for (const r of candidates) {
    if (!kbSelected(kbCfg, r)) continue;
    const last = await db.knowledgeScan.findFirst({ where: { repoId: r.id }, orderBy: { startedAt: "desc" }, select: { status: true, startedAt: true } });
    if (last?.status === ScanStatus.RUNNING) continue;
    if (last && now - last.startedAt.getTime() < kbCfg.refreshIntervalHours * 3_600_000) continue;
    await enqueueScan(r.id, `kb-${r.id}-${r.headCommit}`);
  }
}
