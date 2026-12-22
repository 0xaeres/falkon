import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { verdicts, type Verdict } from "@/lib/sessionVerdicts";
const TTL_MS = 15_000, MAX_ENTRIES = 500;

// The OpenTelemetry SDK is not loaded here: it slowed every route load, and this process never exports spans.
// The format and validity rules match parseTraceparent in @falkon/shared/telemetry.
const TRACEPARENT = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(-[!-~]*)?$/;
const hex = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("hex");

function requestTraceparent(incoming: string | null) {
  const m = incoming && !incoming.includes(",") ? TRACEPARENT.exec(incoming) : null;
  const valid = m && m[1] !== "ff" && !(m[1] === "00" && m[5]) && /[1-9a-f]/.test(m[2]!) && /[1-9a-f]/.test(m[3]!);
  return valid ? `00-${m[2]}-${m[3]}-${m[4]}` : `00-${hex(16)}-${hex(8)}-01`;
}

async function sessionVerdict(cookie: string, traceparent: string | undefined): Promise<Verdict> {
  const key = createHash("sha256").update(cookie).digest("hex");
  const hit = verdicts.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.verdict;
  const res = await fetch(process.env.ENGINE_URL + "/ui/beta/session", {
    headers: { cookie, ...(traceparent && { traceparent }) }, signal: AbortSignal.timeout(3000), cache: "no-store", redirect: "error",
  });
  const verdict: Verdict = res.ok ? { status: 200, ...(await res.json()) } : { status: res.status };
  // 5xx is transient: do not cache it.
  if (verdict.status < 500) {
    verdicts.delete(key);
    verdicts.set(key, { at: Date.now(), verdict });
    if (verdicts.size > MAX_ENTRIES) verdicts.delete(verdicts.keys().next().value!);
  }
  return verdict;
}

export async function proxy(request: NextRequest) {
  const product = process.env.FALKON_BETA_PRODUCT;
  const path = request.nextUrl.pathname;
  const skipVerdict = product === undefined || path === "/account" || path.startsWith("/api/");
  if (!process.env.ENGINE_URL) return skipVerdict ? NextResponse.next() : new Response(null, { status: 503 });
  const headers = new Headers(request.headers);
  const traceparent = requestTraceparent(headers.get("traceparent"));
  if (traceparent) headers.set("traceparent", traceparent);
  else headers.delete("traceparent");
  if (skipVerdict) return NextResponse.next({ request: { headers } });
  if (!product) return new Response(null, { status: 503 });
  const data = await sessionVerdict(headers.get("cookie") ?? "", traceparent).catch(() => ({ status: 503 }) as Verdict);
  if (data.status === 401) return NextResponse.redirect(new URL("/account", request.url));
  if (data.status !== 200) return new Response(null, { status: 503 });
  if (data.product !== product) return new Response(null, { status: 503 });
  if (!data.operator && path !== "/") {
    const [, slug, page, thread, ...rest] = path.split("/");
    const allowed = slug === product && (thread === undefined
      ? ["status", "search", "chat"].includes(page ?? "")
      : page === "chat" && /^[a-zA-Z0-9-]+$/.test(thread) && rest.length === 0);
    if (!allowed) return new Response(null, { status: 404 });
  }
  // Overwrites any client-sent value, so the workspace layout can trust it and skip a second engine call.
  headers.set("x-falkon-beta-operator", data.operator ? "1" : "0");
  headers.set("x-falkon-beta-notice", data.noticeAccepted ? "1" : "0");
  return NextResponse.next({ request: { headers } });
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
