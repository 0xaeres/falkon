// The MCP handlers and the Ask agent live in ./engine (moved from the web package, spec D141).
import { prisma } from "@falkon/db";
import { accessPolicyFromEnv, redisSignals } from "@falkon/shared";
import { productDeps } from "./engine/tools";
import { meter } from "./engine/ask/usage";
import { handleMcpDelete, handleMcpPost } from "./engine/mcp";
import { adminToken, startAdmin } from "./admin";
import { createApp } from "./app";
import { ConnectionService } from "./connections";
import { PrismaProductRegistry } from "./product";
import { KnowledgeService } from "./knowledge";
import { SearchService } from "./search";
import { ProductEvents } from "./events";
import { ThreadService } from "./threads";
import { logger } from "./telemetry/runtime";
import { UiProductService } from "./ui";

// An AUTH_MODE other than none or apiKey throws here: the service refuses to start.
// A set ADMIN_TOKEN shorter than 32 characters throws here too, and the admin token file is created, before anything listens.
adminToken(process.env);
const policy = accessPolicyFromEnv(process.env);
// Best effort: with Redis down the api still serves; ioredis reconnects by itself.
const signals = redisSignals();
const registry = new PrismaProductRegistry(prisma);

const host = process.env.API_HOST ?? "127.0.0.1";
const port = Number(process.env.API_PORT ?? 3001);
const app = await createApp(registry, { post: handleMcpPost, delete: handleMcpDelete }, { policy });
app.enableShutdownHooks();
await app.listen(port, host);
logger.log("info", "api.listening", { host, port });

const connections = new ConnectionService(prisma);
const ui = new UiProductService(prisma, connections, Date.now, undefined, signals, meter.store);
productDeps.generation = async (slug) => (await ui.status(slug)).generation ?? "";
const threads = new ThreadService(prisma, ui, signals);
await startAdmin(process.env, connections, ui, threads, new SearchService(prisma), new KnowledgeService(prisma, ui, signals), new ProductEvents(ui, threads, signals));
