import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

type Verdict = { status: number; product?: string; operator?: boolean };
const verdicts = new Map<string, { at: number; verdict: Verdict }>();
const TTL_MS = 15_000, MAX_ENTRIES = 500;

async function sessionVerdict(cookie: string): Promise<Verdict> {
  const key = createHash("sha256").update(cookie).digest("hex");
  const hit = verdicts.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.verdict;
  const res = await fetch(process.env.ENGINE_URL + "/ui/beta/session", {
    headers: { cookie }, signal: AbortSignal.timeout(3000), cache: "no-store", redirect: "error",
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
  if (product === undefined) return NextResponse.next();
  const path = request.nextUrl.pathname;
  if (path === "/account" || path.startsWith("/api/")) return NextResponse.next();
  if (!process.env.ENGINE_URL || !product) return new Response(null, { status: 503 });
  const data = await sessionVerdict(request.headers.get("cookie") ?? "").catch(() => ({ status: 503 }) as Verdict);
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
  const headers = new Headers(request.headers);
  headers.set("x-falkon-beta-operator", data.operator ? "1" : "0");
  return NextResponse.next({ request: { headers } });
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
