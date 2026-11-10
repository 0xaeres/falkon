import { prisma } from "@falkon/db";
import { nextUtcMidnight, postgresUsageStore, tokensOf, utcDay, type Usage, type UsageStore } from "@falkon/shared";
import { AskError } from "./errors";

/** The usage store and the clock the Ask paths meter with (D231); tests replace both. */
export const meter: { store: UsageStore; now: () => Date } = { store: postgresUsageStore(prisma as never), now: () => new Date() };

/** The usage numbers of a model call as the AI SDK reports them; a provider may leave any of them out. */
interface Reported {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  inputTokenDetails?: { cacheReadTokens?: number };
}

/** Cached input tokens of one call: the SDK's detail field, else its older flat one, else 0. */
export const cachedOf = (u: Reported) => u.inputTokenDetails?.cacheReadTokens ?? u.cachedInputTokens ?? 0;

/** One run's spend: the sum of its calls. A call whose provider reported neither input nor output counts as zero; one log line per run says so. */
export function spent(calls: Reported[], what: string): Usage {
  const unreported = calls.filter((u) => u.inputTokens === undefined && u.outputTokens === undefined).length;
  if (unreported) console.warn(`[usage] ${what}: the provider reported no usage for ${unreported} of ${calls.length} model call(s); counted as zero.`);
  const sum = (f: (u: Reported) => number) => calls.reduce((n, u) => n + f(u), 0);
  return { inputTokens: sum((u) => u.inputTokens ?? 0), outputTokens: sum((u) => u.outputTokens ?? 0), cachedInputTokens: sum(cachedOf), calls: 1 };
}

/** Before any model call: refuses when the Product's tokens today are at or over the daily cap, naming the UTC reset time. No Product, no metering. */
export async function refuseOverDailyCap(product: string | undefined, dailyTokens: number) {
  if (!product) return;
  const now = meter.now();
  const used = tokensOf(await meter.store.get(product, utcDay(now)));
  if (used < dailyTokens) return;
  const reset = nextUtcMidnight(now);
  const fmt = (n: number) => n.toLocaleString("en-US");
  throw new AskError(429, "DAILY_CAP_REACHED", `This Product has used its daily model allowance (${fmt(used)} of ${fmt(dailyTokens)} tokens). It resets at ${reset.toISOString().slice(0, 16).replace("T", " ")} UTC.`, Math.ceil((reset.getTime() - now.getTime()) / 1000));
}

/** Adds one run's usage to the Product's row for today. A failed write is logged and never fails the answer. */
export async function recordUsage(product: string | undefined, u: Usage) {
  if (!product) return;
  try {
    await meter.store.add(product, utcDay(meter.now()), u);
  } catch (e) {
    console.error("[usage] could not record model usage:", e);
  }
}
