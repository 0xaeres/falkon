// Pure mapping from engine rows to the UI contract (Product, Status). No I/O: callers load the rows.
import { createHash } from "node:crypto";
import type { Product, Status } from "@falkon/contracts";
import type { ScanStatus } from "@falkon/db";

export interface RepoFacts {
  name: string; // e.g. github.com/org/repo
  /** SKIPPED has no Repo row: it is a member name the connection's last clean sync did not return. */
  status: "PENDING" | "SYNCING" | "INDEXED" | "FAILED" | "SKIPPED";
  defaultBranch: string | null;
  headCommit: string | null;
  metadata: unknown;
  pushedAt: Date | null;
  lastIndexedAt: Date | null;
  indexRequestedAt: Date | null;
  createdAt: Date;
  /** How the last finished index job ended ("unchanged" | "updated") and when. */
  lastSyncOutcome?: string | null;
  lastSyncAt?: Date | null;
  /** Knowledge base facts (D43), loaded with the repo: the commit last scanned, the exclusion flag, and the latest scan's status. */
  kbScannedCommit?: string | null;
  kbExcluded?: boolean;
  /** A scan, delete or include asked for from the UI and not yet claimed by the backend. */
  kbRequest?: string | null;
  scan?: ScanStatus | null;
}
export interface ConnectionFacts {
  /** The id the UI knows the connection by (its Credential id). */
  credentialId: string | null;
  host: string;
  /** A Product with no connection over plain git remotes. */
  genericGit?: boolean;
  syncError: string | null;
  syncRequestedAt: Date | null;
}
export interface ProductFacts {
  slug: string;
  name: string;
  definition: unknown;
  repoNames: string[];
  createdAt: Date;
}

/** The names a Product shows: its exact `include` (visible before the first sync). */
export const memberNames = (p: Pick<ProductFacts, "definition">) => (p.definition as { include?: string[] } | null)?.include ?? [];

/** The Product's chosen branch per repository id; a repository not listed tracks its default. */
export const trackedBranches = (p: Pick<ProductFacts, "definition">) => (p.definition as { branches?: Record<string, string> } | null)?.branches ?? {};

/** One RepoFacts per member name; a name with no Repo row yet is PENDING, or SKIPPED when its connection has already synced cleanly (the connector skipped it: not found, no access). */
export function withPlaceholders(names: string[], rows: RepoFacts[], createdAt: Date, synced = false): RepoFacts[] {
  const byName = new Map(rows.map((r) => [r.name, r]));
  return names.map((name) => byName.get(name) ?? { name, status: synced ? "SKIPPED" : "PENDING", defaultBranch: null, headCommit: null, metadata: {}, pushedAt: null, lastIndexedAt: null, indexRequestedAt: null, createdAt });
}

export const providerOf = (host: string, genericGit = false): Product["provider"] =>
  genericGit ? "git" : host === "" || host === "github.com" ? "github" : "github-enterprise";
const initialsOf = (name: string) => name.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase();
const timeOf = (r: RepoFacts) => (r.pushedAt ?? r.lastIndexedAt ?? r.createdAt).toISOString();

const STATE = { PENDING: "pending", SYNCING: "indexing", INDEXED: "indexed", FAILED: "failed", SKIPPED: "skipped" } as const;

function repositoryOf(r: RepoFacts, tracked?: string): Product["repositories"][number] {
  const [, organization = "", ...rest] = r.name.split("/"); // host/org/repo
  const name = rest.join("/") || r.name;
  const branch = tracked ?? r.defaultBranch ?? "main";
  const language = (r.metadata as { codeHostMetadata?: { github?: { language?: unknown } } } | null)?.codeHostMetadata?.github?.language;
  return { id: r.name, name, organization, language: typeof language === "string" ? language : "", revision: r.headCommit?.slice(0, 7) ?? "", updated: timeOf(r), branches: [branch], branch, state: STATE[r.status] };
}

/** Latest request marker (connection sync or repo retry) as epoch ms, or null. */
const queuedAt = (repos: RepoFacts[], c: ConnectionFacts | null) => {
  const marks = [c?.syncRequestedAt, ...repos.map((r) => r.indexRequestedAt)].filter((d): d is Date => !!d);
  return marks.length ? Math.max(...marks.map((d) => d.getTime())) : null;
};

export function toUiProduct(row: ProductFacts, repos: RepoFacts[], connection: ConnectionFacts | null, status: Status): Product {
  const host = connection?.host ?? "";
  return {
    id: row.slug,
    name: row.name,
    initials: initialsOf(row.name),
    provider: providerOf(host, connection?.genericGit),
    host,
    repositories: repos.map((r) => repositoryOf(r, trackedBranches(row)[r.name])),
    activeGeneration: status.generation,
    scenario: status.scenario,
    queuedAt: queuedAt(repos, connection),
    ...(connection?.credentialId ? { connectionId: connection.credentialId } : {}),
  };
}

// ---- status ------------------------------------------------------------------------------------------

const generationId = (repos: RepoFacts[]) => "g-" + createHash("sha256").update(repos.map((r) => `${r.name}@${r.headCommit ?? ""}`).sort().join("\n")).digest("hex").slice(0, 6);

/** The status table of ADR 4.5, a pure function of the Product's repos and its connection. */
export function deriveStatus(slug: string, all: RepoFacts[], connection: ConnectionFacts | null): Status {
  const skipped = all.filter((r) => r.status === "SKIPPED");
  const repos = all.filter((r) => r.status !== "SKIPPED"); // a skipped repo is not part of "Indexing N of M"
  const indexed = repos.filter((r) => r.status === "INDEXED");
  const failed = repos.filter((r) => r.status === "FAILED");
  const behind = indexed.filter((r) => r.pushedAt && r.lastIndexedAt && r.pushedAt > r.lastIndexedAt);
  const total = repos.length;
  const inFlight = total - indexed.length - failed.length;
  const nothingIndexable = repos.length === 0 && skipped.length > 0;
  const broken = failed.length > 0 || !!connection?.syncError || nothingIndexable;
  const scenario: Status["scenario"] = broken ? "failed" : indexed.length === 0 ? "building" : inFlight > 0 ? "updating" : behind.length ? "partly-behind" : "current";
  const build: Status["build"] = inFlight > 0 ? "building" : broken && indexed.length === 0 ? "failed" : "idle";
  const generation = indexed.length ? generationId(indexed) : null;
  const generationAt = indexed.reduce<number | null>((m, r) => (r.lastIndexedAt && (m === null || r.lastIndexedAt.getTime() > m) ? r.lastIndexedAt.getTime() : m), null);
  const next = build === "building" ? generationId(repos) : null;
  const count = (n: number) => `${n} ${n === 1 ? "repository" : "repositories"}`;
  const [verdict, sentence] = {
    building: ["Building", `Indexing ${indexed.length} of ${count(total)}.`],
    updating: ["Updating", `Answers use ${generation}. Indexing ${indexed.length} of ${count(total)}.`],
    // Repo names only, never provider error text.
    failed: nothingIndexable ? ["No repositories could be indexed", "Every repository in this Product was skipped by its connection."] : ["Needs attention", failed.length ? `Sync failed for ${failed.slice(0, 3).map((r) => r.name).join(", ")}${failed.length > 3 ? ` and ${failed.length - 3} more` : ""}.` : "The connection could not sync."],
    "partly-behind": ["Partly behind", `${count(behind.length)} behind the latest push.`],
    current: ["Current", `Answers use ${generation} from the latest revision of all ${count(total)}.`],
    behind: ["", ""],
  }[scenario] as [string, string];
  // Only a settled Product reports a finished sync: every repo has one, none still in flight or failed.
  const settled = repos.length > 0 && !broken && inFlight === 0 && repos.every((r) => r.lastSyncAt);
  const lastSync = settled ? { outcome: repos.every((r) => r.lastSyncOutcome === "unchanged") ? ("unchanged" as const) : ("updated" as const), at: Math.max(...repos.map((r) => r.lastSyncAt!.getTime())) } : null;
  // stage: connect, clone, index, ready-check, ready
  const stage = total === 0 ? 0 : indexed.length === total ? 4 : indexed.length > 0 ? 3 : repos.some((r) => r.headCommit) ? 2 : 1;
  return {
    productId: slug,
    verdict,
    sentence,
    generation,
    generationAt,
    nextGeneration: next && next !== generation ? next : null,
    build,
    stage,
    progress: total ? Math.round((100 * indexed.length) / total) : 0,
    sync: broken ? "failed" : "current",
    gaps: [...failed.map((r) => ({ count: 1, title: "Repository failed to sync", detail: r.name })), ...skipped.map((r) => ({ count: 1, title: "Repository skipped", detail: r.name }))],
    scenario,
    lastSync,
  };
}

/** D43: the knowledge base state over the Product's member code repos. Failure detail is fixed text, never the stored scan error. */
export function deriveKnowledge(enabled: boolean, modelConfigured: boolean, repos: RepoFacts[], selected: (name: string) => boolean = () => true): NonNullable<Status["knowledge"]> {
  if (!enabled) return { state: "off" };
  if (!modelConfigured) return { state: "no-model", detail: "No model configured" };
  const mine = repos.filter((r) => !r.kbExcluded && selected(r.name)); // the backend's kbSelected filter
  if (mine.some((r) => r.scan === "RUNNING")) return { state: "scanning" };
  if (mine.some((r) => r.scan === "FAILED")) return { state: "failed", detail: "Last scan failed" };
  if (mine.some((r) => r.scan === "BUDGET_EXHAUSTED")) return { state: "budget-exhausted" };
  if (mine.some((r) => (r.kbRequest === "scan" || r.kbRequest === "include") && !r.kbScannedCommit)) return { state: "pending" }; // a first scan was asked for and the backend has not picked it up
  if (mine.some((r) => r.status === "INDEXED" && !!r.headCommit && r.kbScannedCommit !== r.headCommit)) return { state: "pending" };
  return { state: "ready" };
}
