import { testerProduct } from "./beta";
// UI-shaped Product routes (/ui/products...) on the admin listener: the only way Products are created, edited and deleted.
import { Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Req } from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import { agentToolsRequestSchema, editRequestSchema, setupRequestSchema, syncRequestSchema, type EditRequest, type Product, type Repository, type SetupRequest, type Status } from "@falkon/contracts";
import { RepoKind, type PrismaClient, type ScanStatus } from "@falkon/db";
import { DEFAULT_AGENT_TOOLS, env, knowledgeBaseSchema, loadConfig, memorySignals, scopeFor, utcDay, type KnowledgeBaseConfig, type Signals, type UsageStore } from "@falkon/shared";
import { loadContextResolver } from "../../backend/src/productResolve";
import { configuredLanguageModels } from "./engine/ask/models";
import { ConnectionService } from "./connections";
import { body, error } from "./request";
import { isProductName } from "./product";
import { deriveKnowledge, deriveStatus, memberNames, trackedBranches, toUiProduct, withPlaceholders, type ConnectionFacts, type RepoFacts } from "./uiProduct";

type Db = Pick<PrismaClient, "product" | "repo" | "connection" | "chat" | "knowledgeScan" | "$transaction">;
type Tx = Pick<PrismaClient, "product" | "repo" | "connection" | "chat">;

const notFound = () => error(404, "NOT_FOUND", "Product not found.");
const noConnection = () => error(409, "NO_CONNECTION", "Product has no connection to edit its repositories through.");
const badRepository = () => error(400, "INVALID_REPOSITORY", "A selected repository is not available on this connection.");
const branchConflict = (repo: string, branch: string) => error(409, "BRANCH_CONFLICT", `${repo} is already tracked on branch "${branch}" by another Product on this connection; Falkon tracks one branch per repository.`);
const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === "P2002";

const definitionOf = (include: string[], branches: Record<string, string>) => ({ include, ...(Object.keys(branches).length > 0 && { branches }) });

/** The Repo columns the mappers in uiProduct.ts and `load` read; a new RepoFacts field is added here too. */
const repoColumns = {
  id: true, name: true, status: true, defaultBranch: true, headCommit: true, metadata: true, pushedAt: true, lastIndexedAt: true, indexRequestedAt: true, createdAt: true,
  lastSyncOutcome: true, lastSyncAt: true, kbScannedCommit: true, kbExcluded: true, kbRequest: true, external_codeHostType: true, external_codeHostUrl: true,
} as const;

const KB_TTL_MS = 30_000;
const KB_LOAD_MS = 2_000;

type ConnectionRow = { id: number; config: unknown; syncError: string | null; syncedAt: Date | null; syncRequestedAt: Date | null; credential: { id: string; host: string } | null };
const withCredential = { credential: { select: { id: true, host: true } } } as const;

/** A code host url (`https://github.com`) or a bare host (generic git stores `fixtures.test`). */
const hostOf = (u: string) => { try { return new URL(u).host; } catch { return u; } };

export class UiProductService {
  private readonly cache = new Map<string, { at: number; value: unknown }>();

  constructor(
    private readonly db: Db,
    private readonly connections: ConnectionService,
    private readonly now: () => number = Date.now,
    private readonly loadKb: () => Promise<KnowledgeBaseConfig> = async () => (await loadConfig(env.configPath)).knowledgeBase,
    private readonly signals: Signals = memorySignals(),
    /** Where today's model usage is read for `status` (D231); none, the status carries no usage. */
    private readonly usage?: UsageStore,
    private readonly loadDailyCap: () => Promise<number> = async () => (await loadConfig(env.configPath)).agentTools.dailyTokens,
    /** Whether the operator flag is on and a model is configured (D230); cached like the cap. */
    private readonly loadTier: () => Promise<{ operator: boolean; model: boolean }> = async () => ({
      operator: (await loadConfig(env.configPath)).agentTools.enabled,
      model: (await configuredLanguageModels()).length > 0,
    }),
  ) {}

  /**
   * A config value, cached for 30 s. A failed or slow (2 s) load keeps the last known value, or `fallback` if none was ever
   * loaded, and is retried after the next TTL, so a remote CONFIG_PATH never stalls polls.
   */
  private async cached<T>(key: string, load: () => Promise<T>, fallback: T): Promise<T> {
    const t = this.now();
    const hit = this.cache.get(key);
    if (hit && t - hit.at < KB_TTL_MS) return hit.value as T;
    let value = (hit?.value as T | undefined) ?? fallback;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      value = await Promise.race([load(), new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("config load timed out")), KB_LOAD_MS)))]);
    } catch {
      // keep value
    } finally {
      clearTimeout(timer);
    }
    this.cache.set(key, { at: t, value });
    return value;
  }

  /** The config's knowledgeBase block (the schema default if none was ever loaded). */
  knowledge(): Promise<KnowledgeBaseConfig> {
    return this.cached("knowledgeBase", this.loadKb, knowledgeBaseSchema.parse({}));
  }

  /** Loads everything the mappers need for `rows` in a fixed number of queries. */
  private async load(rows: { slug: string; name: string; definition: unknown; repoNames: string[]; connectionId: number | null; createdAt: Date; updatedAt: Date }[]) {
    const names = [...new Set(rows.flatMap(memberNames))];
    const repos = await this.db.repo.findMany({ where: { name: { in: names }, kind: RepoKind.CODE }, select: repoColumns });
    const conns = await this.db.connection.findMany({ where: { id: { in: rows.flatMap((r) => (r.connectionId === null ? [] : [r.connectionId])) } }, include: withCredential });
    const byConn = new Map<number, ConnectionRow>(conns.map((c) => [c.id, c]));
    // Latest scan per repo in two bounded queries (newest startedAt per repo, then those rows), whatever the history size.
    const ids = repos.map((r) => r.id);
    const newest = await this.db.knowledgeScan.groupBy({ by: ["repoId"], where: { repoId: { in: ids } }, _max: { startedAt: true } });
    const scans = newest.length
      ? await this.db.knowledgeScan.findMany({ where: { OR: newest.map((n) => ({ repoId: n.repoId, startedAt: n._max.startedAt! })) }, orderBy: { id: "desc" }, select: { repoId: true, status: true } })
      : [];
    const latest = new Map<number, ScanStatus>();
    for (const s of scans) if (!latest.has(s.repoId)) latest.set(s.repoId, s.status); // newest id wins a startedAt tie
    const kbCfg = await this.knowledge();
    const selected = kbCfg.repos === "all" ? undefined : scopeFor(kbCfg.repos).allows;
    const modelConfigured = !!(process.env.LLM_BASE_URL && process.env.LLM_API_KEY && process.env.LLM_MODEL);
    return rows.map((row) => {
      const members = memberNames(row);
      const wanted = new Set(members);
      const mine = repos.filter((r) => wanted.has(r.name)).map((r) => ({ ...r, scan: latest.get(r.id) ?? null }));
      const c = row.connectionId === null ? undefined : byConn.get(row.connectionId);
      // ponytail: a sync already running when the Product was edited can finish after the edit and briefly mark a new member Skipped until the queued sync ends; a syncStartedAt column would close that window. A Product with no connection never infers Skipped.
      const facts = withPlaceholders(members, mine, row.createdAt, !!c?.syncedAt && c.syncedAt > row.updatedAt && !c.syncError && !c.syncRequestedAt); // a sync that finished after the last edit, with none pending
      // A Product with no connection (made before /setup was the only way): its host is the code host of its first repo.
      const connection: ConnectionFacts | null = c
        ? { credentialId: c.credential?.id ?? null, host: c.credential?.host ?? (c.config as { url?: string }).url?.replace(/^https?:\/\//, "") ?? "github.com", syncError: c.syncError, syncRequestedAt: c.syncRequestedAt }
        : mine[0]
          ? { credentialId: null, host: hostOf(mine[0].external_codeHostUrl), genericGit: mine[0].external_codeHostType === "genericGitHost", syncError: null, syncRequestedAt: null }
          : null;
      return { row, facts, connection, knowledge: deriveKnowledge(kbCfg.enabled, modelConfigured, facts, selected) };
    });
  }

  private async uiProducts(rows: Parameters<UiProductService["load"]>[0]): Promise<{ product: Product; status: Status }[]> {
    return (await this.load(rows)).map(({ row, facts, connection, knowledge }) => {
      const status = { ...deriveStatus(row.slug, facts, connection), knowledge };
      return { product: toUiProduct(row, facts, connection, status), status };
    });
  }

  private async find(slug: string) {
    const row = isProductName(slug) ? await this.db.product.findUnique({ where: { slug } }) : null;
    if (!row) throw notFound();
    return row;
  }

  async list() {
    return (await this.uiProducts(await this.db.product.findMany({ orderBy: { slug: "asc" } }))).map((p) => p.product);
  }

  async get(slug: string) {
    return (await this.uiProducts([await this.find(slug)]))[0]!.product;
  }

  /** The status, with today's (UTC) model usage and the daily cap (that Product's one row, zero when it has none) and the agent tools setting. */
  async status(slug: string): Promise<Status> {
    const row = await this.find(slug);
    const { status } = (await this.uiProducts([row]))[0]!;
    const tier = await this.cached("agentTier", this.loadTier, { operator: false, model: false });
    const withTools = { ...status, agentTools: { off: row.agentTools === false, ...tier } };
    if (!this.usage) return withTools;
    const day = utcDay(new Date(this.now()));
    const [used, dailyTokens] = await Promise.all([this.usage.get(slug, day), this.cached("dailyTokens", this.loadDailyCap, DEFAULT_AGENT_TOOLS.dailyTokens)]);
    return { ...withTools, usage: { day, ...used, dailyTokens } };
  }

  /** Turns the agent tier off for the Product (`false`) or clears it back to the operator flag (`null`); D230. */
  async setAgentTools(slug: string, agentTools: false | null) {
    await this.find(slug);
    const { count } = await this.db.product.updateMany({ where: { slug }, data: { agentTools } });
    if (count === 0) throw notFound(); // deleted between the read and the write
    this.signals.changed();
    return this.status(slug);
  }

  /** The exact Repo.name of each chosen repository, each of which must be in the connection's code-host listing, and the tracked branch of those not on the listed default (absent means default). */
  private pick(chosen: { id: string; branch: string }[], listing: Repository[]) {
    const defaults = new Map(listing.map((r) => [r.id, r.branch]));
    const ids = chosen.map((c) => c.id);
    if (new Set(ids).size !== ids.length || ids.some((id) => !defaults.has(id))) throw badRepository();
    const branches = Object.fromEntries(chosen.filter((c) => c.branch !== defaults.get(c.id)).map((c) => [c.id, c.branch]));
    return { names: ids, branches, defaults };
  }

  /**
   * Sets the connection's `repos` and `repoBranches` to the union over every UI Product on it (this one replaced by
   * `mine`) and asks for a sync. Another Product's repositories are never dropped. One branch per repository: a
   * repository another Product holds on a different branch (absent means the listed default) is a BRANCH_CONFLICT.
   * ponytail: two concurrent writes on one connection can lose one update; a row lock if that ever matters.
   */
  private async writeUnion(tx: Tx, connectionId: number, slug: string, mine: string[], branches: Record<string, string> = {}, defaults = new Map<string, string>()) {
    const c = await tx.connection.findUniqueOrThrow({ where: { id: connectionId }, include: withCredential });
    const others = await tx.product.findMany({ where: { connectionId, slug: { notIn: [slug] } } });
    for (const id of mine) {
      const held = others.find((o) => memberNames(o).includes(id));
      const theirs = held && (trackedBranches(held)[id] ?? defaults.get(id));
      if (theirs !== undefined && theirs !== (branches[id] ?? defaults.get(id))) throw branchConflict(id.split("/").slice(1).join("/"), theirs);
    }
    const prefix = `${c.credential?.host}/`;
    const all = new Set([...others.flatMap(memberNames), ...mine].filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length)));
    const entries = [...others.flatMap((o) => Object.entries(trackedBranches(o))), ...Object.entries(branches)];
    const repoBranches = Object.fromEntries(entries.filter(([id]) => id.startsWith(prefix)).map(([id, b]) => [id.slice(prefix.length), b]));
    await tx.connection.update({ where: { id: connectionId }, data: { config: { ...(c.config as object), repos: [...all].sort(), repoBranches }, syncRequestedAt: new Date() } });
  }

  async create(input: SetupRequest) {
    const { connectionId, repos } = await this.connections.listing(input.connectionId);
    const { names, branches, defaults } = this.pick(input.repositories, repos);
    try {
      await this.db.$transaction(async (tx) => {
        const repoNames = (await loadContextResolver(tx))({ include: names });
        await this.writeUnion(tx, connectionId, input.id, names, branches, defaults); // first: a conflict leaves no Product row even on a store without rollback
        await tx.product.create({ data: { slug: input.id, name: input.name, definition: definitionOf(names, branches), repoNames, connectionId } });
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw error(409, "ALREADY_EXISTS", "A Product with this slug exists.");
      throw e;
    }
    this.announceRequest();
    return this.get(input.id);
  }

  async edit(slug: string, input: EditRequest) {
    const row = await this.find(slug);
    const conn = row.connectionId === null ? null : await this.db.connection.findUnique({ where: { id: row.connectionId }, include: withCredential });
    if (!conn?.credential) throw noConnection();
    const { repos } = await this.connections.listing(conn.credential.id);
    const { names, branches, defaults } = this.pick(input.repositories, repos);
    await this.db.$transaction(async (tx) => {
      const repoNames = (await loadContextResolver(tx))({ include: names });
      await this.writeUnion(tx, conn.id, slug, names, branches, defaults);
      await tx.product.updateMany({ where: { slug }, data: { name: input.name, definition: definitionOf(names, branches), repoNames } });
    });
    this.announceRequest();
    return this.get(slug);
  }

  /**
   * Removes a Product and its chats (no foreign key ties them), then narrows the connection's repos to what the
   * remaining Products need; the backend sync unlinks the rest and removeOrphans deletes their clones and rows.
   */
  async remove(slug: string) {
    const row = await this.find(slug);
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.product.deleteMany({ where: { slug } });
      if (count === 0) throw notFound();
      await tx.chat.deleteMany({ where: { productId: slug } });
      if (row.connectionId !== null) await this.writeUnion(tx, row.connectionId, slug, []);
    });
    this.announceRequest();
  }

  /** A row the worker claims was written (`request`), and the status changed (`changed`); best effort, the row is the record. */
  private announceRequest() {
    this.signals.request();
    this.signals.changed();
  }

  /** Asks the backend to sync the connection and re-index this Product's failed repos (a fetch into the existing clone, never a reclone); the worker claims it at once on the request signal, its tick is the fallback. */
  async sync(slug: string) {
    const row = await this.find(slug);
    const now = new Date();
    if (row.connectionId !== null) await this.db.connection.updateMany({ where: { id: row.connectionId }, data: { syncRequestedAt: now } });
    await this.db.repo.updateMany({ where: { name: { in: memberNames(row) }, kind: RepoKind.CODE, status: "FAILED" }, data: { indexRequestedAt: now } });
    this.announceRequest();
    return this.status(slug);
  }
}

const setupBody = setupRequestSchema.strict();
const editBody = editRequestSchema.strict();
const syncBody = syncRequestSchema.strict();
const agentToolsBody = agentToolsRequestSchema.strict();

@Controller("ui/products")
export class UiProductsController {
  constructor(@Inject(UiProductService) private readonly products: UiProductService) {}

  @Get()
  async list(@Req() req: IncomingMessage) {
    const product = testerProduct(req);
    return product ? [await this.products.get(product)] : this.products.list();
  }

  @Post()
  async create(@Req() req: IncomingMessage) {
    return this.products.create(await body(req, setupBody));
  }

  @Get(":slug")
  get(@Param("slug") slug: string) {
    return this.products.get(slug);
  }

  @Patch(":slug")
  async edit(@Param("slug") slug: string, @Req() req: IncomingMessage) {
    return this.products.edit(slug, await body(req, editBody));
  }

  @Delete(":slug")
  @HttpCode(204)
  remove(@Param("slug") slug: string) {
    return this.products.remove(slug);
  }

  @Get(":slug/status")
  status(@Param("slug") slug: string) {
    return this.products.status(slug);
  }

  @Patch(":slug/agent-tools")
  async agentTools(@Param("slug") slug: string, @Req() req: IncomingMessage) {
    return this.products.setAgentTools(slug, (await body(req, agentToolsBody)).agentTools);
  }

  @Post(":slug/sync")
  async sync(@Param("slug") slug: string, @Req() req: IncomingMessage) {
    await body(req, syncBody);
    return this.products.sync(slug);
  }
}
