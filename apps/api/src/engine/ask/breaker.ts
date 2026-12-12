import { APICallError, RetryError } from "ai";
import { createModelBreaker } from "@falkon/shared";
import { AskError } from "./errors";

export { TRIP_AFTER, OPEN_MS, OPEN_SPREAD, MAX_CONCURRENT, CAP_RETRY_SECONDS, type Permit } from "@falkon/shared";

const NETWORK_CODES = /^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|UND_ERR_\w+)$/;

/**
 * Whether a model error counts against the model (R4). A whitelist: 5xx, 408 and 429 (or no status, a connection failure) from an
 * APICallError (the last one inside a RetryError), a timeout, and a network failure. Everything else is not classified and is
 * neither success nor failure: other 4xx, a missing key, a bad prompt, an unknown tool, any plain Error (an app bug must never open
 * the breaker). An error event inside the stream arrives as plain error text, so it is not classified either (fail-safe).
 * A user Stop is an AbortError, which does not count; the caller also checks its signal.
 */
export function countsAsFailure(error: unknown): boolean {
  const e = RetryError.isInstance(error) ? error.lastError : error;
  if (APICallError.isInstance(e)) {
    const s = e.statusCode;
    return s === undefined || s >= 500 || s === 408 || s === 429;
  }
  if (!(e instanceof Error)) return false;
  if (e.name === "TimeoutError") return true;
  if (e instanceof TypeError && e.message === "fetch failed") return true;
  const code = (e.cause as { code?: unknown } | undefined)?.code ?? (e as { code?: unknown }).code;
  return typeof code === "string" && NETWORK_CODES.test(code);
}

const refuse = (seconds: number) => new AskError(503, "MODEL_UNAVAILABLE", `The model is temporarily unavailable. Try again in ${seconds} seconds.`, seconds);

/** Per-model circuit breaker and concurrency cap, refusing with the 503 AskError. `now` must be monotonic (milliseconds). */
export const createBreaker = (now?: () => number, random?: () => number) => createModelBreaker(now, random, refuse);

export const breaker = createBreaker();
