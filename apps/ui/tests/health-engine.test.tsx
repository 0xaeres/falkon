// Index health over statuses the engine really derives: the same rows give the Status and the Product.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import type { Product, Status } from "@falkon/contracts";
import { health } from "../src/features/status/health";
import { currentRepositories } from "../src/features/status/repo-state";

// Loaded at run time only: a type import would make the UI's typecheck need the engine's generated database client.
const { deriveStatus, toUiProduct } = createRequire(import.meta.url)("../../api/src/uiProduct") as {
  deriveStatus: (slug: string, repos: RepoFacts[], connection: ConnectionFacts) => Status;
  toUiProduct: (row: object, repos: RepoFacts[], connection: ConnectionFacts, status: Status) => Product;
};
type ConnectionFacts = { credentialId: string; host: string; syncError: string | null; syncRequestedAt: Date | null };
type RepoFacts = {
  name: string; status: "PENDING" | "SYNCING" | "INDEXED" | "FAILED" | "SKIPPED"; defaultBranch: string | null; headCommit: string | null;
  metadata: unknown; pushedAt: Date | null; lastIndexedAt: Date | null; indexRequestedAt: Date | null; createdAt: Date;
};

const NOW = Date.parse("2026-12-25T10:00:00Z");
const at = new Date(NOW - 14 * 60_000);
const connection: ConnectionFacts = { credentialId: "c", host: "github.acme.internal", syncError: null, syncRequestedAt: null };
type Kind = "read" | "failed" | "never" | "pending" | "syncing" | "reading-again" | "skipped";
const repo = (kind: Kind, i: number): RepoFacts => {
  const read = kind === "read" || kind === "failed" || kind === "reading-again";
  const status = ({ read: "INDEXED", failed: "FAILED", never: "FAILED", pending: "PENDING", syncing: "SYNCING", "reading-again": "SYNCING", skipped: "SKIPPED" } as const)[kind];
  return { name: `github.acme.internal/acme/repo-${i}`, status, defaultBranch: "main", headCommit: read ? "abc1234def" : null, metadata: {}, pushedAt: null, lastIndexedAt: read ? at : null, indexRequestedAt: null, createdAt: at };
};
function engine(kinds: Kind[], over: Partial<ConnectionFacts> = {}) {
  const repos = kinds.map(repo);
  const c = { ...connection, ...over };
  const status = deriveStatus("p", repos, c);
  return { status, product: toUiProduct({ slug: "p", name: "P", definition: {}, repoNames: [], createdAt: at }, repos, c, status) };
}
const of = (kinds: Kind[], over: Partial<ConnectionFacts> = {}, seen = false) => {
  const { product, status } = engine(kinds, over);
  return health(product, status, NOW, false, seen);
};

test("one failed repository with no index still says what does not work", () => {
  for (const kinds of [["never", "pending"], ["failed", "pending"]] as Kind[][]) assert.ok(of(kinds).fails);
});

test("the age is the newest read, and is worded as that", () => {
  assert.match(of(["read", "read"]).detail, /has read all 2 repositories, most recently 14 min ago/);
  for (const h of [of(["read", "read"]), of(["read", "read"], { syncError: "x" }), of(["read", "syncing"]), of(["read", "failed"])])
    for (const text of [h.detail, h.works ?? "", h.fails ?? ""]) {
      assert.doesNotMatch(text, /last read/);
      if (text.includes("14 min ago")) assert.match(text, /most recently 14 min ago/);
    }
});

test("failed repositories read before and never read are told apart", () => {
  const mixed = of(["read", "failed", "never"]);
  assert.equal(mixed.headline, "Falkon couldn’t read 2 repositories");
  assert.match(mixed.fails!, /New changes in acme|New changes in repo-1/);
  assert.match(mixed.fails!, /anything in repo-2/);
  assert.equal(of(["read", "failed", "failed"]).headline, "2 repositories stopped updating");
  assert.match(of(["read", "never"]).fails!, /^Anything in repo-1/);
});

test("the other repositories are only called read when their state says so", () => {
  assert.match(of(["read", "read", "failed"]).detail, /The other 2 are read\./);
  assert.match(of(["read", "syncing", "failed"]).detail, /1 other is read\./);
  assert.doesNotMatch(of(["syncing", "failed"]).detail, /other|affected/);
});

test("a status newer than the Product decides by the gap's title, for the headline and the rows alike", () => {
  const stale = engine(["read", "read"]).product;
  for (const [kinds, state] of [[["read", "failed"], "failed"], [["read", "skipped"], "skipped"]] as [Kind[], string][]) {
    const { status } = engine(kinds);
    assert.equal(currentRepositories(stale, status)[1].state, state);
    assert.equal(health(stale, status, NOW).headline, health(engine(kinds).product, status, NOW).headline);
  }
  // The other way round: the Product still says failed, the status has moved on.
  const old = engine(["read", "failed"]).product;
  const { status } = engine(["reading-again", "reading-again"]);
  assert.notEqual(currentRepositories(old, status)[1].state, "failed");
  assert.match(health(old, status, NOW).headline, /reading your code/);
});

test("Sync now marks every repository as being read: the words hold for a Product that was ready", () => {
  const kinds: Kind[] = ["reading-again", "reading-again"];
  assert.equal(engine(kinds).status.generation, null);
  const h = of(kinds);
  assert.equal(h.headline, "Falkon is reading your code");
  assert.equal(h.action!.label, "Choose a question to ask");
  assert.match(h.detail, /Asking works as soon as a repository has been read/);
  assert.doesNotMatch(`${h.headline} ${h.detail} ${h.action!.label}`, /first/i);
  assert.equal(of(kinds, {}, true).headline, "Falkon is reading your code again");
});
