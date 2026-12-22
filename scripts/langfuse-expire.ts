// Deletes Langfuse traces older than 30 days through the public API; free self-hosted Langfuse has no retention policy.
// Run daily by the langfuse-expire service in observability/compose.yml: pnpm --filter @falkon/backend exec tsx ../../scripts/langfuse-expire.ts
// Env: LANGFUSE_HOST, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY. Absent or empty -> one warning, exit 0. API error or failed delete -> exit 1.
// Logs carry status, method and path only: never a key, header or response body.
const PAGE = 50;
const MAX_PAGES = 200;
const RETENTION_DAYS = 30;
const DAY_MS = 86_400_000;

type Log = (severity: "info" | "warn" | "error", event: string, fields?: Record<string, unknown>) => void;
type Deps = {
  env: Record<string, string | undefined>;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  now: () => Date;
  log: Log;
  maxPages?: number;
};

class ApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export async function expire({ env, fetch, now, log, maxPages = MAX_PAGES }: Deps) {
  const host = env.LANGFUSE_HOST?.trim().replace(/\/+$/, "");
  const pub = env.LANGFUSE_PUBLIC_KEY?.trim();
  const secret = env.LANGFUSE_SECRET_KEY?.trim();
  if (!host || !pub || !secret) {
    log("warn", "langfuse.expire.skipped", { reason: "LANGFUSE_HOST, LANGFUSE_PUBLIC_KEY or LANGFUSE_SECRET_KEY not set" });
    return { exitCode: 0, deleted: 0, failed: 0 };
  }
  const cutoff = new Date(now().getTime() - RETENTION_DAYS * DAY_MS).toISOString();
  const headers = { Authorization: "Basic " + Buffer.from(`${pub}:${secret}`).toString("base64"), "Content-Type": "application/json" };
  const path = "/api/public/traces";

  // Errors carry method, path and status only: exception text, parse errors and bodies may echo the Authorization header.
  const call = async (method: "GET" | "DELETE", url: string, body?: unknown) => {
    let res: Response;
    try {
      res = await fetch(url, { method, headers, ...(body !== undefined && { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new ApiError(`${method} ${path} request failed`);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new ApiError(`${method} ${path} returned ${res.status}`, res.status);
    }
    return res;
  };

  let deleted = 0;
  let failed = 0;
  try {
    // One listing pass: nothing is deleted meanwhile, so pages stay stable.
    const ids = new Set<string>();
    for (let page = 1, totalPages = 1; page <= totalPages; page++) {
      if (page > maxPages) throw new ApiError(`GET ${path} page cap ${maxPages} reached`);
      const res = await call("GET", `${host}${path}?limit=${PAGE}&page=${page}&toTimestamp=${encodeURIComponent(cutoff)}`);
      const bad = () => new ApiError(`GET ${path} returned an unexpected body (status ${res.status})`);
      const json = (await res.json().catch(() => undefined)) as { data?: { id?: unknown; timestamp?: unknown }[]; meta?: { totalPages?: unknown } } | undefined;
      if (!Array.isArray(json?.data) || typeof json?.meta?.totalPages !== "number") throw bad();
      totalPages = json.meta.totalPages;
      // Strictly older only: the server filter may be inclusive.
      for (const t of json.data) if (typeof t.id === "string" && typeof t.timestamp === "string" && t.timestamp < cutoff) ids.add(t.id);
    }
    const all = [...ids];
    for (let i = 0; i < all.length; i += PAGE) {
      const batch = all.slice(i, i + PAGE);
      try {
        await call("DELETE", `${host}${path}`, { traceIds: batch });
        deleted += batch.length;
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) throw e;
        failed += batch.length;
        log("error", "langfuse.expire.batch_failed", { error: (e as Error).message, count: batch.length });
      }
    }
  } catch (e) {
    log("error", "langfuse.expire.failed", { error: e instanceof ApiError ? e.message : "unexpected error", deleted, failed });
    return { exitCode: 1, deleted, failed };
  }
  log(failed ? "error" : "info", "langfuse.expire.done", { deleted, failed, cutoff });
  return { exitCode: failed ? 1 : 0, deleted, failed };
}

if (require.main === module) {
  const log: Log = (severity, event, fields) => console.log(JSON.stringify({ timestamp: new Date().toISOString(), severity, service: "langfuse-expire", event, fields }));
  expire({ env: process.env, fetch, now: () => new Date(), log }).then(
    (r) => process.exit(r.exitCode),
    () => process.exit(1),
  );
}
