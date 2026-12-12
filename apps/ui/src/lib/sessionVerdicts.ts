// globalThis, not module state: the proxy and route handlers are separate bundles in one Node process.
type Verdict = { status: number; product?: string; operator?: boolean; noticeAccepted?: boolean };
const g = globalThis as { __falkonVerdicts?: Map<string, { at: number; verdict: Verdict }> };
export const verdicts = (g.__falkonVerdicts ??= new Map());
export type { Verdict };
