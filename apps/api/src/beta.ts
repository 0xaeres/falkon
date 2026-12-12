import { HttpException } from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { prisma, type PrismaClient } from "@falkon/db";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { sendJson } from "./http";
import { body, error } from "./request";
import { sendWebResponse } from "./webAdapter";
import { isProductName } from "./product";

const digest = (code: string) => createHash("sha256").update(code).digest("hex");
const denied = () => error(403, "REGISTRATION_DENIED", "Registration could not be completed.");
const registration = z.object({ code: z.string().length(43), email: z.email().max(254), password: z.string().min(8).max(128) }).strict();
const owners = new WeakMap<IncomingMessage, string>();
const products = new WeakMap<IncomingMessage, string>();
export const testerProduct = (req: IncomingMessage) => products.get(req);
export const markOperator = (req: IncomingMessage) => owners.set(req, "ui");
export const threadOwner = (req: IncomingMessage) => owners.get(req);

const sweep = (db: PrismaClient) => Promise.all([
  db.registrationCode.deleteMany({ where: { expiresAt: { lt: new Date() } } }),
  db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }),
]);

export async function issueCode(db: PrismaClient, expiresAt: Date) {
  await sweep(db);
  const code = randomBytes(32).toString("base64url");
  await db.registrationCode.create({ data: { digest: digest(code), expiresAt } });
  return code;
}

export async function register(db: PrismaClient, input: z.infer<typeof registration>) {
  const { code, email, password } = registration.parse(input);
  const key = digest(code);
  // Reject random guesses before spending CPU on a password hash.
  if (!await db.registrationCode.count({ where: { digest: key, expiresAt: { gt: new Date() } } })) throw denied();
  const hash = await hashPassword(password);
  const id = randomUUID();
  try {
    await db.$transaction(async tx => {
      const { count } = await tx.registrationCode.deleteMany({ where: { digest: key, expiresAt: { gt: new Date() } } });
      if (!count) throw denied();
      await tx.user.create({ data: { id, name: email, email: email.toLowerCase(), accounts: {
        create: { id: randomUUID(), accountId: id, providerId: "credential", password: hash },
      } } });
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw denied();
    throw e;
  }
}

export function betaAccess(env: Record<string, string | undefined>, db = prisma) {
  const product = env.FALKON_BETA_PRODUCT;
  if (product === undefined && env.FALKON_BETA_OPERATOR_ID === undefined && env.BETTER_AUTH_URL === undefined && env.BETTER_AUTH_SECRET === undefined) return;
  if (!product || !isProductName(product) || !env.BETTER_AUTH_URL || !env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32)
    throw Error("Beta requires FALKON_BETA_PRODUCT, BETTER_AUTH_URL and a BETTER_AUTH_SECRET of at least 32 characters.");
  const url = new URL(env.BETTER_AUTH_URL);
  const origin = url.origin;
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
      || env.BETTER_AUTH_URL.replace(/\/$/, "") !== origin)
    throw Error("BETTER_AUTH_URL must be an HTTPS origin (HTTP is supported on loopback).");
  void sweep(db).catch(() => undefined);
  // Limit: 10 requests per 60s per client IP and path on register and sign-in; Better Auth's own limiter sees no client IP, so this one runs first.
  const hits = new Map<string, { count: number; reset: number }>();
  const limited = (req: IncomingMessage, path: string) => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    // Only the UI proxy reaches this port, and it appends the real client to x-forwarded-for.
    const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim();
    const key = (forwarded || req.socket.remoteAddress) + path;
    const hit = hits.get(key) ?? { count: 0, reset: now + 60_000 };
    hit.count++;
    hits.set(key, hit);
    return hit.count > 10;
  };
  const auth = betterAuth({ baseURL: origin, secret: env.BETTER_AUTH_SECRET, database: prismaAdapter(db, { provider: "postgresql" }),
    emailAndPassword: { enabled: true, disableSignUp: true }, trustedOrigins: [origin],
    session: { disableSessionRefresh: true }, advanced: { disableCSRFCheck: false },
  });
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    try {
      const path = (req.url ?? "").split("?")[0];
      const method = req.method;
      if (req.headers["x-falkon-beta-product"] !== undefined && req.headers["x-falkon-beta-product"] !== product)
        return sendJson(res, 403, { message: "UI configuration mismatch." });
      const headers = new Headers();
      for (const name of ["cookie", "origin", "content-type", "sec-fetch-site"]) {
        const value = req.headers[name];
        if (typeof value === "string") headers.set(name, value);
      }
      if (method !== "GET" && headers.get("origin") !== origin)
        return sendJson(res, 403, { message: "Origin denied." });
      if (method === "POST" && (path === "/api/auth/register" || path === "/api/auth/sign-in/email") && limited(req, path))
        return sendJson(res, 429, { message: "Too many attempts. Try again later." });
      if (path === "/api/auth/register" && method === "POST") {
        await register(db, await body(req, registration));
        return sendJson(res, 201, { registered: true });
      }
      if ((path === "/api/auth/sign-in/email" || path === "/api/auth/sign-out") && method === "POST") {
        const payload = await body(req, path.endsWith("/email") ? z.object({ email: z.email(), password: z.string().max(128) }).strict() : z.object({}).strict());
        return await sendWebResponse(res, await auth.handler(new Request(origin + path, { method, headers, body: JSON.stringify(payload) })));
      }
      const session = await auth.api.getSession({ headers });
      if (!session) return sendJson(res, 401, { message: "Sign in required." });
      const operator = session.user.id === env.FALKON_BETA_OPERATOR_ID;
      if (method === "GET" && path === "/ui/beta/session") return sendJson(res, 200, { product, operator });
      if (operator) { owners.set(req, "ui"); return next(); }
      const base = "/ui/products/" + product;
      const suffix = path?.startsWith(base) ? path.slice(base.length) : undefined;
      const collection = suffix === "/threads";
      const thread = /^\/threads\/[a-zA-Z0-9-]+$/.test(suffix ?? "");
      let allowed = false;
      if (method === "GET") {
        allowed = path === "/ui/products" || ["", "/status", "/search", "/events"].includes(suffix ?? "?")
          || collection || thread || /^\/threads\/[a-zA-Z0-9-]+\/stream$/.test(suffix ?? "");
      } else if (method === "POST") {
        allowed = collection || /^\/threads\/[a-zA-Z0-9-]+\/(messages|stop)$/.test(suffix ?? "");
      } else if (method === "DELETE") {
        allowed = thread;
      }
      if (!allowed) return sendJson(res, 404, { message: "Not found." });
      products.set(req, product);
      owners.set(req, "beta:" + session.user.id);
      next();
    } catch (e) {
      if (e instanceof HttpException) return sendJson(res, e.getStatus(), e.getResponse());
      return sendJson(res, 500, { message: "Account service unavailable." });
    }
  };
}
