/**
 * Server-model usage per Product per UTC day (D231): the `UsageStore` port, the UTC day helpers and the Postgres adapter.
 * One row per Product per day; an add is one atomic SQL statement, so concurrent runs never lose an increment.
 */
import type { Sql } from "./provenance";

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  calls: number;
}

export interface UsageStore {
  /** Adds to the Product's row for `day` (`YYYY-MM-DD`, UTC), creating it. */
  add(product: string, day: string, usage: Usage): Promise<void>;
  /** That row; all zero when the Product has none for the day. One row read, whatever the history. */
  get(product: string, day: string): Promise<Usage>;
}

/** The UTC day of an instant, `YYYY-MM-DD`. */
export const utcDay = (now: Date) => now.toISOString().slice(0, 10);
/** The next 00:00 UTC after `now`: when the daily cap resets. */
export const nextUtcMidnight = (now: Date) => new Date(Date.parse(utcDay(now)) + 86_400_000);
/** What the caps count: input plus output tokens (cached input is already inside input). */
export const tokensOf = (u: Pick<Usage, "inputTokens" | "outputTokens">) => u.inputTokens + u.outputTokens;

export function postgresUsageStore(db: Sql): UsageStore {
  return {
    async add(product, day, u) {
      await db.$executeRawUnsafe(
        `INSERT INTO "ModelUsage" (product, day, "inputTokens", "outputTokens", "cachedInputTokens", calls) VALUES ($1, $2::date, $3::int, $4::int, $5::int, $6::int)
         ON CONFLICT (product, day) DO UPDATE SET "inputTokens" = "ModelUsage"."inputTokens" + EXCLUDED."inputTokens", "outputTokens" = "ModelUsage"."outputTokens" + EXCLUDED."outputTokens",
           "cachedInputTokens" = "ModelUsage"."cachedInputTokens" + EXCLUDED."cachedInputTokens", calls = "ModelUsage".calls + EXCLUDED.calls`,
        product, day, u.inputTokens, u.outputTokens, u.cachedInputTokens, u.calls,
      );
    },
    async get(product, day) {
      const [r] = await db.$queryRawUnsafe<Usage[]>(`SELECT "inputTokens", "outputTokens", "cachedInputTokens", calls FROM "ModelUsage" WHERE product = $1 AND day = $2::date`, product, day);
      return r ? { inputTokens: r.inputTokens, outputTokens: r.outputTokens, cachedInputTokens: r.cachedInputTokens, calls: r.calls } : { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, calls: 0 };
    },
  };
}
