// In-memory UsageStore for tests without a database: the semantics the Postgres adapter must match (usage.contract.ts).
import type { Usage, UsageStore } from "./usage";

export function fakeUsageStore(): UsageStore & { gets: number } {
  const rows = new Map<string, Usage>();
  const store = {
    gets: 0,
    async add(product: string, day: string, u: Usage) {
      const k = `${product}|${day}`;
      const r = rows.get(k) ?? { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, calls: 0 };
      rows.set(k, { inputTokens: r.inputTokens + u.inputTokens, outputTokens: r.outputTokens + u.outputTokens, cachedInputTokens: r.cachedInputTokens + u.cachedInputTokens, calls: r.calls + u.calls });
    },
    async get(product: string, day: string) {
      store.gets++;
      return { ...(rows.get(`${product}|${day}`) ?? { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, calls: 0 }) };
    },
  };
  return store;
}
