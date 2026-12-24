import { test } from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "@falkon/db";
import type { KnowledgeBaseConfig } from "@falkon/shared";
import { discussionTick, kbTick } from "./ticks";

const HOUR = 3_600_000;
const HEAD = "a".repeat(40);
const columnRef = Symbol("headCommit");

interface Row {
  id: number;
  name: string;
  kind: "CODE" | "KNOWLEDGE";
  status: "INDEXED" | "PENDING";
  headCommit: string | null;
  kbScannedCommit: string | null;
  kbRequest: string | null;
  kbExcluded: boolean;
  connectionIds: number[];
}
const row = (id: number, o: Partial<Row> = {}): Row => ({ id, name: `r${id}`, kind: "CODE", status: "INDEXED", headCommit: HEAD, kbScannedCommit: null, kbRequest: null, kbExcluded: false, connectionIds: [1], ...o });

/** The subset of Prisma's `where` the ticks use, with SQL's null rule for `not`. */
function matches(r: any, where: any): boolean {
  return Object.entries<any>(where ?? {}).every(([k, v]) => {
    if (k === "OR") return v.some((w: any) => matches(r, w));
    if (k === "connections") return r.connectionIds.some((id: number) => v.some.connectionId.in.includes(id));
    if (v && typeof v === "object" && "not" in v) return v.not === null ? r[k] !== null : r[k] !== null && r[k] !== (v.not.equals === columnRef ? r.headCommit : v.not);
    if (v && typeof v === "object" && "in" in v) return v.in.includes(r[k]);
    return r[k] === v;
  });
}

function fakeDb(o: { repos?: Row[]; configs?: unknown[]; scans?: { repoId: number; status: string; startedAt: Date }[] }) {
  const db = {
    repos: o.repos ?? [],
    configs: o.configs ?? [],
    codeReads: 0,
    connection: { findMany: async () => db.configs.map((config, i) => ({ id: i + 1, config })) },
    repo: {
      fields: { headCommit: columnRef },
      findMany: async ({ where }: any) => {
        if (where.kind === "CODE") db.codeReads++;
        return db.repos.filter((r) => matches(r, where)).map((r) => ({ ...r, connections: r.connectionIds.map((id) => ({ connection: { config: db.configs[id - 1] } })) }));
      },
    },
    discussionSyncState: { findMany: async () => [] },
    knowledgeScan: { findFirst: async ({ where }: any) => (o.scans ?? []).filter((s) => s.repoId === where.repoId).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0] ?? null },
  };
  return db;
}
const as = (db: ReturnType<typeof fakeDb>) => db as unknown as PrismaClient;

const kbCfg = (o: Partial<KnowledgeBaseConfig> = {}): KnowledgeBaseConfig => ({ enabled: true, repos: "all", refreshIntervalHours: 24, ...o }) as KnowledgeBaseConfig;

async function runKb(db: ReturnType<typeof fakeDb>, cfg = kbCfg(), ready = true) {
  const indexed: number[] = [];
  const scans: string[] = [];
  await kbTick(as(db), cfg, () => ready, async (id) => indexed.push(id), async (_, jobId) => scans.push(jobId));
  return { indexed, scans };
}

const gh = { type: "github", token: { env: "T" }, discussions: true };
const settings = { discussionSyncIntervalMs: 15 * 60_000, discussionReconcileIntervalMs: 7 * 24 * HOUR };

async function runDiscussions(db: ReturnType<typeof fakeDb>) {
  const ids: number[] = [];
  await discussionTick(as(db), settings, async (d) => ids.push(d.repoId));
  return ids;
}

test("knowledge base off or no model: no code repository is read, pending knowledge repositories are still enqueued", async () => {
  for (const [cfg, ready] of [[kbCfg({ enabled: false }), true], [kbCfg(), false]] as const) {
    const db = fakeDb({ repos: [row(1), row(2, { kind: "KNOWLEDGE", status: "PENDING" })] });
    assert.deepEqual(await runKb(db, cfg, ready), { indexed: [2], scans: [] });
    assert.equal(db.codeReads, 0);
  }
});

test("a knowledge base turned on between two ticks is picked up", async () => {
  const db = fakeDb({ repos: [row(1)] });
  assert.deepEqual((await runKb(db, kbCfg({ enabled: false }))).scans, []);
  assert.deepEqual((await runKb(db, kbCfg(), false)).scans, []);
  assert.deepEqual((await runKb(db)).scans, [`kb-1-${HEAD}`]);
});

test("only an indexed, selected repository with an unscanned head is scheduled", async () => {
  const db = fakeDb({
    repos: [row(1), row(2, { status: "PENDING" }), row(3, { headCommit: null }), row(4, { kbScannedCommit: HEAD }), row(5, { kbScannedCommit: "b".repeat(40) }), row(6, { kbExcluded: true })],
  });
  assert.deepEqual((await runKb(db)).scans, [`kb-1-${HEAD}`, `kb-5-${HEAD}`]);
});

test("a held request, a running scan and the refresh interval each block a scheduled scan", async () => {
  const ago = (ms: number) => new Date(Date.now() - ms);
  const db = fakeDb({
    repos: [row(1, { kbRequest: "scan" }), row(2), row(3), row(4)],
    scans: [
      { repoId: 2, status: "RUNNING", startedAt: ago(100 * HOUR) },
      { repoId: 3, status: "SUCCEEDED", startedAt: ago(23 * HOUR) },
      { repoId: 4, status: "SUCCEEDED", startedAt: ago(25 * HOUR) },
    ],
  });
  assert.deepEqual((await runKb(db)).scans, [`kb-4-${HEAD}`]);
});

test("pull request sync off: no code repository is read; turned on between two ticks it is picked up", async () => {
  const db = fakeDb({ repos: [row(1), row(2, { connectionIds: [2] })], configs: [{ ...gh, discussions: false }, { type: "git", url: "https://x.io/r.git" }] });
  assert.deepEqual(await runDiscussions(db), []);
  assert.equal(db.codeReads, 0);
  db.configs[0] = gh;
  assert.deepEqual(await runDiscussions(db), [1]);
});
