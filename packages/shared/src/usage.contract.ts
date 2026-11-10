// Behaviour every UsageStore adapter must show (D231). Run against the in-memory fake in usage.test.ts and against Postgres in
// apps/api/src/usageIsolation.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Usage, UsageStore } from "./usage";

const u = (inputTokens: number, outputTokens: number, cachedInputTokens = 0): Usage => ({ inputTokens, outputTokens, cachedInputTokens, calls: 1 });
const ZERO: Usage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, calls: 0 };

export function usageStoreContract(name: string, make: () => Promise<UsageStore>, skip: string | false = false) {
  test(`${name}: a Product with no row reads zero, not an error`, { skip }, async () => {
    assert.deepEqual(await (await make()).get("alpha", "2026-11-10"), ZERO);
  });

  test(`${name}: adds accumulate in one row per Product per day; other days and Products are separate`, { skip }, async () => {
    const s = await make();
    await s.add("alpha", "2026-11-10", u(10, 5, 4));
    await s.add("alpha", "2026-11-10", u(1, 2));
    await s.add("alpha", "2026-11-11", u(100, 100));
    await s.add("beta", "2026-11-10", u(7, 7));
    assert.deepEqual(await s.get("alpha", "2026-11-10"), { inputTokens: 11, outputTokens: 7, cachedInputTokens: 4, calls: 2 });
    assert.deepEqual(await s.get("alpha", "2026-11-11"), { inputTokens: 100, outputTokens: 100, cachedInputTokens: 0, calls: 1 });
    assert.deepEqual(await s.get("beta", "2026-11-10"), { inputTokens: 7, outputTokens: 7, cachedInputTokens: 0, calls: 1 });
  });

  test(`${name}: concurrent adds lose no increment`, { skip }, async () => {
    const s = await make();
    await Promise.all(Array.from({ length: 50 }, () => s.add("alpha", "2026-11-10", u(3, 2, 1))));
    assert.deepEqual(await s.get("alpha", "2026-11-10"), { inputTokens: 150, outputTokens: 100, cachedInputTokens: 50, calls: 50 });
  });
}
