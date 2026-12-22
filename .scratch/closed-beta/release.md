# Closed beta release dossier

Date 2026-12-22. Candidate: cycle branch `loop/closed-beta-s6` at the slice 6a merge `9399f0c` on top of `main` `ae773ed` (slices 1 to 5). The sibling eval repo is on branch `loop/closed-beta-s6b` (commits `e5aeffa`, `0c3b458`), not yet merged. Everything ran on this machine (Apple M2, 8 GiB, Docker 8 CPUs) against disposable Compose projects, with the Next.js proxy as the only ingress. No staging host exists, so real-ingress overhead is not measured. No file was pushed or deployed.

## Release decision

All four ADR 0001 section 9 checks passed (table below), so the regression gate is met on a runnable environment. The decision to release to testers still depends on the items under "Not verified", especially the live-provider Ask checks and a real ingress, which the owner must accept or close.

## ADR section 9 gate

| Check | Command or evidence | Result |
| --- | --- | --- |
| 1 Tool contract | contract tests inside `pnpm test` (shared 390, api 426 pass, backend 122 pass; 0 failed) | pass |
| 2 Search golden | `sh scripts/ops-smoke.sh` on the cycle tip: `PASS golden-baseline`, `PASS golden-stability` | pass |
| 3 Ask quality | 80 questions paired, `clone-tools`, `claude-sonnet-5-5`, FALKON_DIR at the cycle checkout | pass: recall difference -0.0148 [-0.0671, +0.0321] (floor -0.10); 7 wins, 8 losses (limit 14); failed 0, malformed 0, leaks 0; dev -0.0208, hidden -0.0057 |
| 4 Ops | `sh scripts/ops-smoke.sh`: cold start, seed, search, index, API, admin auth, oversized file, resync, delete repo, teardown all PASS; memory 453.83 MB against the 654 MB reference | pass |

The first two ops smoke attempts failed at `cold-start` because the Zoekt Go module download in the Docker build failed (network); a standalone build of that stage then succeeded and the third run passed.

Ask quality detail: precision 0.5542 against 0.5912 (-0.0371 [-0.0794, +0.0036]); cost per question $0.0391 against $0.0389; 10 dropped spans; mean 5.35 turns. Spend this cycle about $3.13 reported (5-question pilot, then 75 more questions, ledger cap set to the existing ledger plus $5). The `claude` CLI login is the claude.ai subscription, so this cost counts against plan limits rather than an API bill. Run records are in `.scratch/falkon-mvp/eval-runs/sonnet/` and the shared `ledger.jsonl`. The reference is the earlier recorded Sonnet floor, not a re-run on the candidate.

## Tests and builds

- `pnpm install --frozen-lockfile`, `pnpm db:generate`, `pnpm typecheck`: pass on the cycle tip. Shared tests run without `opsSmoke.test.ts` (known 15-minute hang per test on this machine). The backend and api suites skip 20 and 18 Postgres cases because `PROVENANCE_TEST_DATABASE_URL` is not set.
- Sibling eval repo, `FALKON_DIR` at the cycle checkout: `pnpm typecheck` clean, `pnpm test` 157 pass, 0 fail. Preflight ran as part of both O3 runs and passed (42 repositories, full history).
- UI production build: the baseline recorded a Next.js security advisory (build stops once, then continues on retry). Not upgraded; still a release follow-up.

## Two-user browser smoke

`sh .scratch/closed-beta/run-browser-beta-smoke.sh` (production images, beta mode, fake model): 18 passed, 0 failed. It covers signed-out redirect, registration (operator first, then two testers), duplicate email denied, notice before first chat and server refusal until accepted, each tester sees only their own thread, cross-user read/write/stream/stop/delete all return the same 404 as a random id, operator-only routes closed to testers, session kill behind the proxy cache, sign-out.

## Performance against the baseline

`sh .scratch/closed-beta/run-browser-baseline.sh`, three runs, 50 observations per metric. Baseline (candidate `c1c17c5`) from `baseline.md`. Limits approved for auth and ingress: +10 ms status and search p95, +25 ms first streamed chunk.

| Metric | Baseline | Run 1 | Run 2 | Run 3 | Median | Delta | Limit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Status via proxy p95 | 4.76 ms | 6.61 | 12.32 | 4.49 | 6.61 | +1.85 ms | +10 ms: pass (run 2 alone, +7.56 ms, also within) |
| Search via proxy p95 | 7.28 ms | 10.06 | 10.95 | 8.05 | 10.06 | +2.78 ms | +10 ms: pass |
| First streamed chunk p95 | 26.93 ms | 69.46 | 27.30 | 24.61 | 27.30 | +0.37 ms | +25 ms: pass on the median; run 1 alone broke it (+42.5 ms) |
| Route load `/fixtures/status` p95 | 80.59 ms | 99.21 | 97.14 | 101.41 | 99.21 | +18.6 ms (+23%) | none approved |
| First-load JS | 263,869 B transfer | 264,985 | same | same | | +1,116 B | none |

Regression to record: first-chunk p95 varied from 24.61 to 69.46 ms across identical runs, so a single run cannot prove the limit; the median passes. Route load is consistently about 23% slower in all three runs (more UI, account and notice code since the baseline); no ceiling was approved for it, so the owner decides whether it matters. These runs use `AUTH_MODE=none` on the baseline harness, so they do not include session checks on a signed-in beta request. The two-user smoke covers that behavior but not its timing. The `repoRefactor*DeltaPct` fields in the harness output compare against an older, non-comparable baseline and are ignored.

## Langfuse workflow (live, disposable stack, fake model)

Full report: not committed (`.loop/logs/6c-langfuse-live.md` on the cycle host). Results:

- Self-hosted Langfuse 3.155.0 came up with headless project and key creation.
- One tester turn was captured server-side: trace `beta-chat-turn`, user id a 64-hex keyed hash (not the email), session id equal to the thread id, fake credential and `password=` text stored as `[REDACTED]`, none of them in any service log.
- A dataset item was created from that trace through the API, exported with `pnpm eval beta-export --langfuse-dataset falkon-beta-review` into `datasets/beta.json`, and `pnpm eval pilot --dataset beta --list` listed it as 2 runs (clone-tools, clone-research). List only, no paid run. The generated `beta.json` was deleted and is not committed.
- Expiry: two traces dated 31 days ago and one fresh. Batch `DELETE /api/public/traces` returned HTTP 200. `langfuse-expire.ts` exited 0 with `{"deleted":2,"failed":0}`; about 35 seconds later both old traces were gone and the fresh one remained. The compose `langfuse-expire` service ran once in the real image without error.

## Recovery

Provider timeout, stream disconnect and reconnect without a duplicate turn, and stall recovery are covered by the slice 3 automated tests (in the green suite) and by the 2026-12-20 live drill on a separate Compose project (provider timeout, failed index, recovery, collector-down fail-open). They were not repeated live through the proxy in this slice.

## Live Ask with a real model (2026-12-22)

`live-ask.mjs` drives the browser UI on a disposable stack whose API takes `LLM_*` from the owner's `.env` through compose `env_file` (the loop never read it). Output: `live-ask-result.txt`. Each case settled in 4.6 to 7.1 s with the first response in 0.6 to 1.1 s. Greet citation: grounded answer naming `src/greet.ts` with source buttons. Absent symbol: abstained ("Not enough evidence to answer") with no source buttons. Explicit feature ref: grounded answer with sources, but it cited `fixtures.test/archive` `src/legacy.ts` on the feature ref rather than the atlas `feature.txt` the scripted case used; the question names no repository, so this is a valid reading, not a defect. Spend: three questions, well under $1.

## Route load follow-up (2026-12-22)

The machine was loaded by background scanners (Xprotect near 100% CPU, load average 4 to 10) during re-measurement, so the recorded 80.59 ms baseline could not be reproduced: the baseline commit itself measured 127 and 149 ms, the tip 150 and 160 ms (+11 to +23 ms). Deleting the UI proxy gave about 110 ms twice, but a later repeat read 155 to 242 ms, so the cause is not proven. First-load JS grew only 0.4%. As a low-risk mitigation the proxy no longer imports the OpenTelemetry SDK; it validates an incoming `traceparent` with the same rules and otherwise generates a fresh one (the UI process never exported spans). With it, three runs read 141, 142 and 166 ms against 150 and 160 ms before: a possible 10 to 20 ms gain inside the noise. A conclusive comparison needs a quiet machine; rerun `run-browser-baseline.sh` on the tip and on `c1c17c5` interleaved.

## Not verified

- Real ingress or staging overhead; the local Next.js proxy is the only ingress measured.
- Restart of the API behind the proxy and live stream reconnect in this slice (tests and the earlier drill only).
- Tempo and the OTEL collector carry metadata only; only the log search was checked.
- A human review of a captured beta case; the dataset item was created through the API as a stand-in. The daily 86400-second loop of the expiry service (first run only). Retention applies to the Langfuse project; other sinks have no 30-day deletion.
- Sibling eval repo changes were merged into its main after consolidation.
- Known earlier limits stand: concurrent-sync `lastSync` race, no API-to-worker trace link, Next.js advisory.
