// The UsageStore contract (packages/shared/src/usage.contract.ts) against the Postgres adapter. Skipped unless
// PROVENANCE_TEST_DATABASE_URL names a local database ending in `_test` (every run empties its ModelUsage table).
import { after } from "node:test";
import { PrismaClient } from "@falkon/db";
import { postgresUsageStore } from "@falkon/shared";
import { usageStoreContract } from "../../../packages/shared/src/usage.contract";

const url = process.env.PROVENANCE_TEST_DATABASE_URL;
let db: PrismaClient | undefined;
after(() => db?.$disconnect());

usageStoreContract("postgres usage store", async () => {
  const u = url ? new URL(url) : undefined;
  if (!u || !u.pathname.endsWith("_test") || !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) throw new Error("PROVENANCE_TEST_DATABASE_URL must name a local database ending in _test");
  db ??= new PrismaClient({ datasourceUrl: url });
  await db.$executeRawUnsafe(`TRUNCATE "ModelUsage"`);
  return postgresUsageStore(db);
}, url ? false : "PROVENANCE_TEST_DATABASE_URL not set");
