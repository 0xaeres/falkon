// Deletes Langfuse traces older than LANGFUSE_RETENTION_DAYS (default 30) through the public API; free self-hosted Langfuse has no retention policy.
// Run daily by the langfuse-expire service in observability/compose.yml: pnpm --filter @falkon/backend exec tsx ../../scripts/langfuse-expire.ts
// Env: LANGFUSE_HOST, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY. Absent or empty -> one warning, exit 0. API error or failed delete -> exit 1.
// Logs carry status, method and path only: never a key, header or response body.
const PAGE = 50;
const MAX_PAGES = 200;
const DAY_MS = 86_400_000;

type Log = (severity: "info" | "warn" | "error", event: string, fields?: Record<string, unknown>) => void;
type Deps = {
  env: Record<string, string | undefined>;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  now: () => Date;
  log: Log;
  maxPages?: number;
};

class ApiError extends Error {}

export async function expire({ env, fetch, now, log, maxPages = MAX_PAGES }: Deps) {
  const host = env.LANGFUSE_HOST?.trim().replace(/\/+$/, "");
  const pub = env.LANGFUSE_PUBLIC_KEY?.trim();
  const secret = env.LANGFUSE_SECRET_KEY?.trim();
  if (!host || !pub || !secret) {
    log("warn", "langfuse.expire.skipped", { reason: "LANGFUSE_HOST, LANGFUSE_PUBLIC_KEY or LANGFUSE_SECRET_KEY not set" });
    return { exitCode: 0, deleted: 0, failed: 0 };
  }
  const days = Number(env.LANGFUSE_RETENTION_DAYS) > 0 ? Number(env.LANGFUSE_RETENTION_DAYS) : 30;
  const cutoff = new Date(now().getTime() - days * DAY_MS).toISOString();
  const headers = { Authorization: "Basic " + Buffer.from(`${pub}:${secret}`).toString("base64"), "Content-Type": "application/json" };
  const path = "/api/public/traces";

  // Never put the error text in a log: it may echo the Authorization header.
  const call = async (method: "GET" | "DELETE", url: string, body?: unknown) => {
    let res: Response;
    try {
      res = await fetch(url, { method, headers, ...(body !== undefined && { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new ApiError(`${method} ${path} request failed`);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw Object.assign(new ApiError(`${method} ${path} returned ${res.status}`), { status: res.status });
    }
    return res;
  };

  let deleted = 0;
  let failed = 0;
  let listings = 0;
  let page = 1;
  const handled = new Set<string>();
  try {
    while (true) {
      if (listings++ >= maxPages) throw new ApiError(`page cap ${maxPages} reached`);
      const res = await call("GET", `${host}${path}?limit=${PAGE}&page=${page}&toTimestamp=${encodeURIComponent(cutoff)}`);
      const rows = ((await res.json()) as { data?: { id: string; timestamp: string }[] }).data ?? [];
      if (rows.length === 0) break;
      // Strictly older only: the server filter may be inclusive. Delete is asynchronous, so ids already sent can be listed again.
      const ids = rows.filter((t) => t.timestamp < cutoff && !handled.has(t.id)).map((t) => t.id);
      if (ids.length === 0 && rows.length < PAGE) break;
      for (const id of ids) handled.add(id);
      if (ids.length === 0) {
        page++;
        continue;
      }
      try {
        await call("DELETE", `${host}${path}`, { traceIds: ids });
        deleted += ids.length;
      } catch (e) {
        if ([401, 403].includes((e as { status?: number }).status ?? 0)) throw e;
        failed += ids.length;
        log("error", "langfuse.expire.batch_failed", { error: (e as Error).message, count: ids.length });
      }
      page = 1; // deleted traces shift the later pages
    }
  } catch (e) {
    log("error", "langfuse.expire.failed", { error: (e as Error).message, deleted, failed });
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
