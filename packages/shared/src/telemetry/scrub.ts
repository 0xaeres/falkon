const MAX_STRING_BYTES = 64 * 1024;
const REDACTED = "[REDACTED]";
const errorFields = ["name", "message", "stack", "cause"] as const;
const sensitiveKey = /password|passwd|secret|token|api[-_]?key|private[-_]?key|authorization|cookie/i;
const headers = /(\b(?:proxy-authorization|authorization|set-cookie|cookie)'?\s*:)[^\r\n]*(?:\r?\n[ \t]+[^\r\n]*)*/gi;
const jsonScalars = /([,{]\s*("(?:\\.|[^"\\\r\n])*")\s*:\s*)(?:"(?:\\.|[^"\\\r\n])*"?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/g;
const assignments = new RegExp(
  String.raw`((?<![\w-])(?=[\w-]+\s*[:=])[\w-]*(?:${sensitiveKey.source})[\w-]*\s*[:=]\s*)(?:"(?:\\.|[^"\\\r\n])*"?|'(?:\\.|[^'\\\r\n])*'?|(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+|[^\s&#;,}]*)`,
  "gi",
);
const bearer = /\bBearer\s+[A-Za-z0-9._~+\/=-]+/gi;
const basic = /\bBasic\s+[A-Za-z0-9+/]+=*/gi;
const jwt = /\beyJ[\w-]+\.[\w-]+\.[\w-]*(?:\.[\w-]+){0,2}/g;
const apiKeys = /\b(?:sk-|sk_live_|sk_test_|ghp_|gho_|github_pat_|xox[bap]-)[\w-]+/gi;
// An unterminated block (cut by a limit) is redacted to the end of the text.
const privateKey = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const awsKey = /\bAKIA[0-9A-Z]{16}\b/g;
const urlCredentials = /(:\/\/)[^/\s?#@]+@/g;

export function createTelemetryScrubber(secrets: readonly string[] = []) {
  const explicit = [...new Set(secrets.filter(Boolean))].sort((a, b) => b.length - a.length);
  const secretPattern = explicit.length > 0
    ? new RegExp(explicit.map((secret) => secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g")
    : undefined;

  function scrubString(value: string) {
    // Read far enough past the cap to catch explicit secrets that straddle it.
    const prefix = value.slice(0, MAX_STRING_BYTES + (explicit[0]?.length ?? 0));
    let cleaned = prefix
      .replace(privateKey, REDACTED)
      .replace(jsonScalars, (match, prefix: string, key: string) => {
        const name = key.includes("\\") ? JSON.parse(key) : key.slice(1, -1);
        return sensitiveKey.test(name) ? prefix + '"' + REDACTED + '"' : match;
      })
      .replace(headers, "$1 " + REDACTED)
      .replace(urlCredentials, "$1" + REDACTED + "@")
      .replace(assignments, "$1" + REDACTED)
      .replace(bearer, "Bearer " + REDACTED)
      .replace(basic, "Basic " + REDACTED)
      .replace(jwt, REDACTED)
      .replace(apiKeys, REDACTED)
      .replace(awsKey, REDACTED);
    if (secretPattern) cleaned = cleaned.replace(secretPattern, REDACTED);
    const bytes = Buffer.from(cleaned);
    if (bytes.length <= MAX_STRING_BYTES) return cleaned;
    let end = MAX_STRING_BYTES;
    while ((bytes[end]! & 0xc0) === 0x80) end--;
    return bytes.toString("utf8", 0, end);
  }

  return function scrub(value: unknown): unknown {
    const ancestors = new WeakSet<object>();
    let remaining = 256;

    function visit(value: unknown, depth: number): unknown {
      remaining--;
      if (typeof value === "string") return scrubString(value);
      if (typeof value === "bigint") return scrubString(value.toString());
      if (typeof value === "function" || typeof value === "symbol") return undefined;
      if (value === null || typeof value !== "object") return value;
      if (ancestors.has(value)) return "[Circular]";
      if (depth >= 32 || remaining <= 0) return "[Truncated]";

      ancestors.add(value);
      try {
        if (value instanceof Date) {
          return Number.isFinite(Date.prototype.getTime.call(value))
            ? scrubString(Date.prototype.toISOString.call(value))
            : null;
        }
        if (value instanceof Map || value instanceof Set) {
          const items = value instanceof Map ? Map.prototype.entries.call(value) : Set.prototype.values.call(value);
          const result: unknown[] = [];
          for (const item of items) {
            if (remaining <= 0) break;
            result.push(visit(item, depth + 1));
          }
          return result;
        }
        if (Array.isArray(value)) {
          const name = Object.getOwnPropertyDescriptor(value, 0)?.value;
          if (value.length === 2 && typeof name === "string" && sensitiveKey.test(name)) {
            remaining--;
            return [scrubString(name), REDACTED];
          }
          const result: unknown[] = [];
          for (let i = 0; i < value.length && remaining > 0; i++) {
            result.push(visit(Object.getOwnPropertyDescriptor(value, i)?.value, depth + 1));
          }
          return result;
        }
        const entries: [string, unknown][] = [];
        const error = value instanceof Error;
        if (error) {
          for (const field of errorFields) {
            if (remaining > 0 && field in value) entries.push([field, visit(value[field], depth + 1)]);
          }
        }
        for (const key in value) {
          if (remaining <= 0) break;
          if (error && errorFields.some((field) => field === key)) continue;
          const field = Object.getOwnPropertyDescriptor(value, key);
          if (!field) continue;
          if (sensitiveKey.test(key)) {
            entries.push([scrubString(key), REDACTED]);
            remaining--;
          } else {
            entries.push([scrubString(key), visit(field.value, depth + 1)]);
          }
        }
        return Object.fromEntries(entries);
      } finally {
        ancestors.delete(value);
      }
    }

    try {
      return visit(value, 0);
    } catch {
      return REDACTED;
    }
  };
}

export function scrubTelemetry(value: unknown, secrets?: readonly string[]): unknown {
  return createTelemetryScrubber(secrets)(value);
}
