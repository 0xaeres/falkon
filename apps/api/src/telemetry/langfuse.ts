// The only place chat content leaves the process (to the self-hosted Langfuse). Every other sink gets metadata only.
// Fails open: nothing here throws into, or waits on, a chat turn.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { createExportQueue, createTelemetryLogger, createTelemetryScrubber } from "@falkon/shared";

type Env = Record<string, string | undefined>;
type Fetch = (url: string, init: RequestInit) => Promise<Response>;
type Log = (event: string, fields?: Record<string, unknown>) => void;
export type LangfuseTurn = {
  /** The request owner (`beta:<account id>`); anything else (operator, MCP, unknown) is not exported. */
  owner: string | undefined;
  threadId: string;
  /** Active trace id; a fresh one is made when the caller has none. */
  traceId?: string;
  input: string;
  /** Final UI messages of the turn; the last assistant message is the output. */
  messages: readonly unknown[];
  /** The turn was ended by a Stop. */
  stopped?: boolean;
};
type Item = { body: string };

const BETA = "beta:";
const KEY_LABEL = "falkon:langfuse:account-pseudonym:v1";
const MAX_BACKOFF_MS = 60_000;
const TEXT_CAP = 64 * 1024;
const TEXT_SLACK = 1024;
const MAX_ITEM = 512 * 1024;
const MAX_RESPONSE = 64 * 1024;

/** Joins text parts, never reading more than `cap` characters (plus slack for secrets that straddle it). */
function boundedText(parts: readonly unknown[] | undefined) {
  let out = "";
  for (const p of parts ?? []) {
    if (out.length >= TEXT_CAP + TEXT_SLACK) break;
    const part = p as { type?: string; text?: unknown } | null;
    if (part?.type === "text" && typeof part.text === "string") out += part.text.slice(0, TEXT_CAP + TEXT_SLACK - out.length);
  }
  return out;
}

/** Reads at most MAX_RESPONSE bytes of the body, then cancels it; the export deadline aborts a hung body. */
async function boundedBody(res: Response) {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < MAX_RESPONSE) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks).toString("utf8", 0, MAX_RESPONSE);
}

export function createLangfuse(env: Env, opts: { fetch?: Fetch; log?: Log; capacity?: number; timeoutMs?: number; now?: () => number } = {}) {
  const { LANGFUSE_HOST: host, LANGFUSE_PUBLIC_KEY: publicKey, LANGFUSE_SECRET_KEY: secretKey, BETTER_AUTH_SECRET: authSecret } = env;
  const send = opts.fetch ?? ((url, init) => fetch(url, init));
  const now = opts.now ?? Date.now;
  const secrets = [publicKey, secretKey, authSecret].filter((s): s is string => !!s);
  const logger = opts.log ? undefined : createTelemetryLogger("api", secrets);
  const log: Log = opts.log ?? ((event, fields) => logger!.log("warn", event, fields));
  const scrub = createTelemetryScrubber(secrets);
  const text = (value: string) => scrub(value) as string;

  let endpoint: string | undefined;
  try { if (host && publicKey && secretKey && authSecret) endpoint = new URL("/api/public/ingestion", host).href; } catch { /* invalid host: disabled below */ }
  const authorization = endpoint ? "Basic " + Buffer.from(`${publicKey}:${secretKey}`).toString("base64") : "";
  const pseudonymKey = authSecret ? createHmac("sha256", authSecret).update(KEY_LABEL).digest() : undefined;

  let disabled = !endpoint;
  let skipped = 0;
  let failures = 0;
  let pausedUntil = 0;
  let warned = false; // the disabled warning: once per process
  let outageLogged = false; // the outage warning: once per outage
  const warnDisabled = (fields: Record<string, unknown>) => { if (!warned) { warned = true; log("langfuse_export_disabled", fields); } };

  async function exportItem({ body }: Item, signal: AbortSignal) {
    if (disabled) return;
    // The one pause check: a backlog queued before an outage cannot keep sending during back-off.
    if (now() < pausedUntil) { skipped++; return; }
    let status: number | undefined;
    try {
      const res = await send(endpoint!, { method: "POST", headers: { authorization, "content-type": "application/json" }, body, signal, redirect: "error" });
      status = res.status;
      if (status === 401 || status === 403) {
        // A rotated or revoked key: stop for the life of the process (a reload is out of scope).
        disabled = true;
        void res.body?.cancel().catch(() => undefined);
        return warnDisabled({ reason: "credentials rejected", status });
      }
      const reply = await boundedBody(res);
      if (status >= 300 && status !== 207) throw new Error("status");
      // Langfuse answers 207 with per-event results; any listed error is a failed export.
      if (status === 207 && (JSON.parse(reply) as { errors?: unknown[] }).errors?.length) throw new Error("rejected");
      failures = 0;
      outageLogged = false;
    } catch {
      failures++;
      pausedUntil = now() + Math.min(1_000 * 2 ** (failures - 1), MAX_BACKOFF_MS);
      if (!outageLogged) { outageLogged = true; log("langfuse_export_failed", { reason: "export failed", ...(status && { status }) }); }
      throw new Error("export failed");
    }
  }
  const queue = createExportQueue<Item>(opts.capacity ?? 64, exportItem, opts.timeoutMs ?? 2_000);

  function lastAssistant(messages: readonly unknown[]) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i] as { role?: string; parts?: unknown[]; metadata?: Record<string, unknown> } | null;
      if (m?.role === "assistant") return { output: boundedText(m.parts), meta: m.metadata ?? {} };
    }
    return { output: "", meta: {} as Record<string, unknown> };
  }

  return {
    get dropped() { return queue.dropped + skipped; },
    get timedOut() { return queue.timedOut; },
    get disabled() { return disabled; },
    flush: queue.flush,
    /** Queues one beta turn for export. Never throws, never awaits the network. */
    capture(turn: LangfuseTurn) {
      try {
        if (!turn.owner?.startsWith(BETA) || turn.owner.length === BETA.length) return;
        if (!endpoint) return warnDisabled({ reason: "missing or invalid configuration" });
        const { output, meta } = lastAssistant(turn.messages);
        const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
        // No answer text is an error; text without the finish metadata is partial.
        const outcome = turn.stopped ? "stopped" : !output ? "error" : meta.totalOutputTokens === undefined ? "partial" : "ok";
        const traceId = turn.traceId ?? randomBytes(16).toString("hex");
        // inputUnits/outputUnits: the scrubber redacts any key containing "token".
        const body = JSON.stringify({ batch: [{ id: randomUUID(), type: "trace-create", timestamp: new Date(now()).toISOString(), body: {
          id: traceId,
          name: "beta-chat-turn",
          userId: createHmac("sha256", pseudonymKey!).update(turn.owner.slice(BETA.length)).digest("hex"),
          sessionId: turn.threadId,
          input: text(turn.input.slice(0, TEXT_CAP + TEXT_SLACK)),
          output: text(output),
          metadata: {
            outcome,
            model: typeof meta.modelName === "string" ? text(meta.modelName) : undefined,
            inputUnits: count(meta.totalInputTokens),
            outputUnits: count(meta.totalOutputTokens),
            responseTimeMs: count(meta.totalResponseTimeMs),
          },
        } }] });
        if (body.length > MAX_ITEM) { skipped++; return; }
        queue.enqueue({ body });
      } catch {
        // A telemetry fault must not touch the turn.
      }
    },
  };
}

let shared: ReturnType<typeof createLangfuse> | undefined;
const exporter = () => shared ??= createLangfuse(process.env);
/** The single call site's entry: queues a beta turn for Langfuse. */
export const captureBetaTurn = (turn: LangfuseTurn) => { try { exporter().capture(turn); } catch { /* fail open */ } };
/** For shutdown: waits for queued exports up to `ms`, resolving false when they did not finish. */
export const flushLangfuse = (ms: number) => (shared ? shared.flush(ms) : Promise.resolve(true));

/** Nest calls this when the app closes (main.ts enables shutdown hooks). */
@Injectable()
export class LangfuseShutdown implements OnApplicationShutdown {
  async onApplicationShutdown() { await flushLangfuse(2_000); }
}
