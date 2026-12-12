# Slice 3 audit

Initial source audit, 2026-12-12. Tracker is slice 3 in spec.md; no new issue required.

| Call | Existing protection | Gap and action |
| --- | --- | --- |
| Ask/UI agent (`agent.ts`) | Per-provider/model breaker, 5 transient failures, one recovery probe, 8 permits, explicit cancellation and permanent-error classification. Existing breaker and agent integration tests cover these. | No idle/total provider deadline for UI calls. Add bounded streaming timeout, visible error, failure accounting and retry coverage. |
| Title (`chat.ts`) | Shares Ask outcomes and skips open/probing breaker. | Bypasses concurrency permit, no deadline/cancel. Admit a separate permit, skip saturated naming, bound call and forward turn cancellation. |
| `research_codebase` (`engine/research.ts`) | Returns a research brief; vanilla/client-model workflow. | No server model call, so no breaker needed. |
| Knowledge base (`shared/src/kb/llm.ts`, called by backend scan) | Retries 429/5xx/network errors with jitter, per-attempt 10-minute timeout. | Separate retry-only client: no breaker/probe/cap/model isolation; cancellation misses initial abort and backoff. Reuse breaker state machine in shared, preserve API error adapter; protect each KB operation and make retries cancellable. Process-local state, not a distributed cap. |

Transport audit: `LiveAnswers` drains independently of HTTP clients and resumes from the first chunk; API adapter uses a backpressure-aware pipeline and cancels the reader on close. Replay bytes and reader count/lifetime are unbounded. Cancellation removes a wake callback without resolving its pending pull. Bound replay and readers, expire stale readers and settle pending pulls. Model timeout will expose silent stalls to the existing watchdog. Existing watchdog already retries transport errors and reloads persisted state on 204; verify real proxy handlers and restart loss without another POST.

Seams authorized by task: public provider clients/agent streams, LiveAnswers responses, API thread routes, Next proxy route handlers over HTTP, watchdog transport. No schema, dependency, prompt/tool text, or account changes planned.
