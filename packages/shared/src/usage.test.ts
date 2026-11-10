import { test } from "node:test";
import assert from "node:assert/strict";
import { nextUtcMidnight, postgresUsageStore, tokensOf, utcDay } from "./usage";
import { fakeUsageStore } from "./usage.fake";
import { usageStoreContract } from "./usage.contract";

usageStoreContract("fake usage store", async () => fakeUsageStore());

test("UTC day: 23:59:59.999 and 00:00:00 UTC fall on different days; the reset is the next 00:00 UTC whatever the local zone", () => {
  assert.equal(utcDay(new Date("2026-11-10T23:59:59.999Z")), "2026-11-10");
  assert.equal(utcDay(new Date("2026-11-11T00:00:00.000Z")), "2026-11-11");
  assert.equal(nextUtcMidnight(new Date("2026-11-10T23:59:59.999Z")).toISOString(), "2026-11-11T00:00:00.000Z");
  assert.equal(nextUtcMidnight(new Date("2026-11-11T00:00:00.000Z")).toISOString(), "2026-11-12T00:00:00.000Z");
  assert.equal(nextUtcMidnight(new Date("2026-12-31T12:00:00Z")).toISOString(), "2027-01-01T00:00:00.000Z");
});

test("the caps count input plus output; cached input is inside input", () => {
  assert.equal(tokensOf({ inputTokens: 7, outputTokens: 3 }), 10);
});

test("postgres adapter: an add is one INSERT ... ON CONFLICT DO UPDATE adding to the stored values (atomic, no read first); a get reads one row by key", async () => {
  const sql: { q: string; v: unknown[] }[] = [];
  const store = postgresUsageStore({ $executeRawUnsafe: async (q, ...v) => (sql.push({ q, v }), 1), $queryRawUnsafe: async <T>(q: string, ...v: unknown[]) => (sql.push({ q, v }), [] as T) });
  await store.add("alpha", "2026-11-10", { inputTokens: 1, outputTokens: 2, cachedInputTokens: 3, calls: 1 });
  assert.equal(sql.length, 1);
  assert.match(sql[0]!.q, /^INSERT INTO "ModelUsage"/);
  assert.match(sql[0]!.q, /ON CONFLICT \(product, day\) DO UPDATE SET "inputTokens" = "ModelUsage"\."inputTokens" \+ EXCLUDED\."inputTokens"/);
  assert.match(sql[0]!.q, /calls = "ModelUsage"\.calls \+ EXCLUDED\.calls/);
  assert.deepEqual(sql[0]!.v, ["alpha", "2026-11-10", 1, 2, 3, 1]);
  assert.deepEqual(await store.get("alpha", "2026-11-10"), { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, calls: 0 });
  assert.equal(sql.length, 2);
  assert.match(sql[1]!.q, /WHERE product = \$1 AND day = \$2::date$/);
});
