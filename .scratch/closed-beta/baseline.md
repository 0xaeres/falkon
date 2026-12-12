# Closed beta baseline

Initial run on 2026-12-11. Readiness-gated replay on 2026-12-12.

## Scope and limitations

Report-only baseline at candidate `c1c17c5217e9d9ec3f0f0a5a85546ef45ae81cae`. No product source was changed. No paid model calls were made. All local Ask observations used the repository fake model; they validate plumbing, not answer quality. Staging ingress, telemetry credentials, and exact live model availability were not verified, so there is no live-ingress or live-model performance/quality result here.

The candidate was built and exercised in a clean worktree with no operator `.env`. Reproduction should use a fresh worktree at this commit and confirm no `.env` is present before running commands; do not copy one in. Commands below use only checked-in config and explicit fixture settings.

## Host and fixture pins

- Candidate: `c1c17c5217e9d9ec3f0f0a5a85546ef45ae81cae`.
- Host: macOS 26.6.2, Apple M2, 8 CPU cores, 8 GiB RAM. Docker 29.0.1 (`eedd969`), Compose v2.40.3-desktop.1; Docker Linux/aarch64 VM: 8 CPUs, 4,109,217,792 bytes memory.
- Initial runtime: Node v25.2.1, pnpm 10.28.0, Postgres 17.11 and Redis 7.4.11. The readiness-gated replay used host Node v24.11.1, pnpm 10.28.0, Postgres 17.12 and Redis 7.4.12. Zoekt source ref `0e68f41329d9c37f46942d4731495fa05b07882a`.
- UI browser: Playwright Core 1.58.2 with Chrome for Testing Headless Shell 158.0.8127.18 on macOS ARM64.
- Production candidate image: `falkon-smoke-app`. The initial smoke and O3 preflight used `sha256:8bfe5b7970b08156dddadfcc1a4d7ab5dc4537fe21e25bd04b568c92c45a8b7a`. The readiness-gated browser replay built `sha256:a4d3a068b056868ce498c50588021005712eee9bf3714be4dbd9b4d0209acfa2` from the same candidate.
- Source fixture tree objects: atlas `d6cbc7173c5ffa9f9a31a70c4a57db78de617dfe`, ledger `e258b79030112d1e7ac2a58754493b884eb9b90a`, worker `6f5fdd4ef1d70c4b06b3254a971b787997351c1b`, archive `32d661a96252bcd7923af379cd5abbff4e9b35bb`. Golden expected JSON `7699286e2181a024e5ddb664845a17480356d42b`; golden queries `7af08190ff937e0dd9a3446196b417440b0fecfc`; fixture config `f2d313811e1614f9ca63c8b0c7f8aefe7b817a55`.
- Disposable indexed fixture repo HEADs (main and `v1` tag point to the same commit): atlas `54b985f824dea57dd7c0ba41f16ec79987d601b7` (feature `d24f154d60b234b934472d9a2642f7349e8dc6b3`); ledger `130e98c6c4d531367075189212a39bbb7756f09b` (feature `160ff28e9496472e71d4c4fa37b93732aaf758b9`); worker `70163d453531c6a5440312a6418ec56776431299` (feature `e10d04c563397f6a67e475bfd32a6c4868f975fc`); archive `841960f7a90c97ea1ab56cdfe81db27d830bba7b` (feature `648ade18a8e8e28a75a7bd9d8c46e7cf88525110`).

## Install, generation, typecheck, tests

Reproduction from repository root in a fresh clean worktree:

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm typecheck
pnpm test
```

All four commands passed. UI test suites: 45/45 and 127/127 pass. Workspace totals: 1,021 passed, 37 skipped, 0 failed (1,058 tests). Backend skipped 20 and API skipped 17 database integration cases because `PROVENANCE_TEST_DATABASE_URL` was not set. No lockfile changes. API tests logged a non-failing timeout while fetching the models.dev catalog.

Typecheck and the workspace suite passed again before the readiness-gated replay. Focused mock checks confirmed the runner waits through missing or mismatched generations and non-current status, and stops before opening a browser page if either status endpoint fails or the 30-poll limit is reached.

## Operations smoke and golden checks

Command: `sh scripts/ops-smoke.sh` — exit 0. Passed prerequisites, fixture creation, cold-start, seed, atlas/ledger/worker/archive searchability, indexing, API, admin auth, oversized-file handling, golden baseline, golden stability, resync, delete-repo, memory, and teardown. Both `PASS golden-baseline` and `PASS golden-stability` were observed. Five-service stack peak/reference observation was 426.96 MB against the script's 654 MB reference ceiling. Isolated Compose project was `falkon-eval-smoke-88822` on ports 3301/3302; teardown removed its volumes and network.

## UI production build

Command: `pnpm --filter @falkon/ui build`.

- First attempt: exit 1 after compile/type generation/static generation reached the Next.js security advisory. Exact advisory: `Error [SecurityFatalError]: Your version of Next.js is affected by a known security vulnerability.` and `**We strongly recommend you upgrade Next.js.**` It also said: `This command stopped to show the upgrade recommendation. Retry the same command to continue the original task.`
- Immediate retry of the exact command: exit 0. It printed: `⚠ Your version of Next.js is affected by a known security vulnerability. This command is continuing after the upgrade reminder.` Routes completed successfully.

This baseline did not upgrade dependencies; retain the advisory as a release follow-up.

## Browser, proxy, and streamed timing

Provision the exact measured browser tools outside the candidate checkout. The browser binary below matches the cached executable used for measurement. From the candidate checkout, after the production image is available:

```sh
browser_tools="$(mktemp -d /tmp/falkon-beta-browser.XXXXXX)"
npm install --prefix "$browser_tools" --no-save playwright-core@1.58.2
curl --fail --silent --show-error --location \
  https://storage.googleapis.com/chrome-for-testing-public/158.0.8127.18/mac-arm64/chrome-headless-shell-mac-arm64.zip \
  -o "$browser_tools/chromium.zip"
unzip -q "$browser_tools/chromium.zip" -d "$browser_tools"
export PLAYWRIGHT_CORE_MODULE="$browser_tools/node_modules/playwright-core/index.mjs"
export CHROMIUM_EXECUTABLE_PATH="$browser_tools/chrome-headless-shell-mac-arm64/chrome-headless-shell"
SMOKE_API_PORT=3313 SMOKE_ADMIN_PORT=3314 SMOKE_UI_PORT=3315 SMOKE_CONTROL_PORT=3316 \
  sh .scratch/closed-beta/run-browser-baseline.sh
```

The launcher applies `.scratch/closed-beta/ops-smoke-extension.patch` to the stock smoke in a temporary script and uses `.scratch/closed-beta/browser-baseline.mjs` for browser observations. The readiness-gated replay used disposable Compose project `falkon-eval-smoke-57589`. The API used the existing `apps/api/src/engine/ask/fakeOpenAi.ts`, with `AUTH_MODE=none`, KB disabled and a local-only API and UI proxy. The fixture Product seed used the exact names `fixtures.test/atlas`, `fixtures.test/ledger`, `fixtures.test/worker` and `fixtures.test/archive`. UI status uses literal Product include names. The wildcard seed made search work while leaving the UI status generation unset.

Before the first page load or warmup, the runner required direct and proxied status to be `current` with the same nonempty generation. Both returned `g-d409ad`.

For each p95 below, nearest-rank index was `ceil(n*0.95)-1`. Proxy/admin requests used 5 warmups then 50 timed observations. Route page loads used 50 observations, each in a fresh BrowserContext, without explicit warmups. Stream timing used 50 observations without warmups; first byte was the first CDP `Network.dataReceived` event from the Next proxy POST `/api/products/fixtures/threads/{id}/messages`, measured from request start. Fake/local model timing is not representative of a remote provider or production ingress.

| Measurement | Samples | p95 |
| --- | ---: | ---: |
| Browser load `/fixtures/status` | 50 | 80.59 ms |
| UI proxy status `GET /api/products/fixtures/status` | 50 (+5 warmups) | 4.76 ms |
| UI proxy search `GET /api/products/fixtures/search?q=fixture_marker&regex=0&case=0&limit=500` | 50 (+5 warmups) | 7.28 ms |
| Direct admin status `GET /ui/products/fixtures/status` | 50 (+5 warmups) | 5.94 ms |
| Direct admin search, same query | 50 (+5 warmups) | 9.00 ms |
| First streamed chunk through Next proxy | 50 | 26.93 ms |

First route-load resource summary: 14 unique `/_next/static/*.js` assets; browser performance entries summed to 263,869 transfer bytes and 259,669 encoded body bytes.

All 50 timed streams completed. Earlier 50-sample runs recorded route p95 from 71.32 to 94.73 ms and first-stream p95 between 19.40 and 41.64 ms. Those runs checked fixture readiness after sampling. The table uses the readiness-gated replay.

Three scripted UI Ask checks completed through the proxy. The `greet` case showed a `Read source 1` button for `fixtures.test/atlas::src/greet.ts:1-3`. The absent `missingSymbol` case showed "Not enough evidence to answer." The explicit-ref case scripted a `read_file` call at ref `feature` and showed the resulting citation for `fixtures.test/atlas/feature.txt`. These cases exercise the browser, proxy, stream, citation and abstention UI with fixed model responses. Actual branch selection and live answer quality remain release checks.

The readiness-gated six-service smoke reported 895.18 MB after browser traffic. The initial five-service stock smoke reported 426.96 MB. The script's 654 MB reference is informational, and both runs passed. The service counts and workloads differ.

### Comparison guard and proposed overhead method

The older `.scratch/repo-refactor/baseline.md` records direct status p95 of 4.5 ms and search p95 of 7.4 ms, plus first-load JS of 280.6 KB. The direct paths and query match. The current run added a UI service, browser route loads and Ask traffic. The older baseline cannot support a verdict under the 2% guard because the environments and workloads differ. It has no UI proxy, browser load or streamed timing.

For the post-auth and telemetry comparison, use the same production build procedure, ingress configuration, fixture Product and repository revisions, browser and viewport, request mix, load, sample counts, warmup, timing boundary and percentile method. Run the baseline and candidate through the same ingress and compare each route under those conditions. Report both absolute and percentage deltas. The numeric overhead limit needs approval before account implementation.

## Unchanged sync baseline

Not measured. The stock fixture Product has `connectionId: null`, so it does not exercise a reliable local Connection sync path. Do not infer an unchanged-sync timing from resync smoke. For a comparable delta baseline, attach a disposable local Git fixture Connection and repeatedly trigger a no-op sync through the same UI status/proxy path; record sync completion signal and confirm zero Zoekt index jobs. This requires a stable fixture connection and completion signal before timing.

## Unpaid eval preflight and unavailable prerequisites

The sibling eval checkout was `/Users/aeres/Desktop/projects/falkon-eval` at `03b06755be0bfeedce76442a0d8121ffc9eeced4`. The corpus at `/Users/aeres/Desktop/projects/falkon/.local/eval` was mounted read-only. From the eval checkout, `FALKON_DIR=<candidate-worktree> pnpm typecheck` and `FALKON_DIR=<candidate-worktree> pnpm test` both exited 0. All 140 harness tests passed.

Run the following in a Bash subshell from that eval checkout after the five-service smoke builds `falkon-smoke-app`. Set `FALKON_DIR` to the clean candidate checkout. The eval harness generates the normal vanilla O3 config. Reuse the exact smoke image for the three app services.

```bash
set -euo pipefail
export FALKON_DIR=/absolute/path/to/candidate
export EVAL_O3_DIR=/Users/aeres/Desktop/projects/falkon/.local/eval
export EVAL_PORT=3460
export FALKON_BETA_O3_STATE="$(mktemp -d /tmp/falkon-beta-o3.XXXXXX)"
export FALKON_BETA_O3_PROJECT="falkon-closed-beta-o3-$$"
export ADMIN_TOKEN="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')"
unset EVAL_API_KEY_FILE
compose() {
  docker compose --env-file /dev/null -p "$FALKON_BETA_O3_PROJECT" \
    -f "$FALKON_BETA_O3_STATE/compose.json" "$@"
}
trap 'test ! -f "$FALKON_BETA_O3_STATE/compose.json" || compose down -v --remove-orphans' EXIT
pnpm exec tsx -e '
  import {writeFileSync} from "node:fs";
  import {join} from "node:path";
  import {stackFiles} from "./stack.ts";
  const files = stackFiles({
    o3Dir: process.env.EVAL_O3_DIR!, repoRoot: process.env.FALKON_DIR!,
    port: Number(process.env.EVAL_PORT), project: process.env.FALKON_BETA_O3_PROJECT!,
  });
  const {services} = files.compose;
  for (const name of ["backend", "api", "zoekt"] as const) services[name].image = "falkon-smoke-app";
  const {build, ...backend} = services.backend;
  const compose = {...files.compose, services: {...services, backend}};
  const state = process.env.FALKON_BETA_O3_STATE!;
  writeFileSync(join(state, "config.json"), JSON.stringify(files.config));
  writeFileSync(join(state, "compose.json"), JSON.stringify(compose));
'
compose up -d --no-build --pull never
for attempt in {1..30}; do
  if compose exec -T backend pnpm --filter @falkon/backend exec tsx \
    ../../scripts/seed-product.ts o3 O3 'github.com/openmrs/*'; then break; fi
  if [ "$attempt" -eq 30 ]; then exit 1; fi
  sleep 2
done
for attempt in {1..30}; do
  if pnpm eval preflight --arms clone-tools; then exit 0; fi
  if [ "$attempt" -eq 30 ]; then exit 1; fi
  sleep 4
done
```

The preflight passed. All 42 repositories matched their manifest commits and had full history, and all 104 gold paths were readable. The stack used KB off, `MCP_HISTORY_TOOLS=off`, `MCP_GIT_TOOLS=off` and `AUTH_MODE=none`. Preflight listed tools and read files through MCP. Teardown removed the disposable stack and volumes.

The Sonnet reference under the candidate's `.scratch/falkon-mvp/eval-floor/` covers all 48 dev and 32 hidden questions. ADR 0001 records recall of 0.973 dev and 0.923 hidden. The stored stdout identifies `claude-sonnet-5-5` and the runs have zero failed, malformed or flagged records. `claude auth status` confirmed the harness CLI is signed in. Live availability of that exact model still needs confirmation. Offline reports use `pnpm eval report --model sonnet --arms clone-tools` or `pnpm eval report --model haiku --arms clone-tools` from the eval checkout with `FALKON_DIR` set to the main checkout for access to historical Haiku runs. The Sonnet command has no current candidate runs to pair. The historical Haiku run flags both occur on the same hidden case, `xrepo-framework-to-chart-25`, with actual Grep and Read invocations.

The 80 stored Sonnet reference calls cost $3.11 total, about $0.19 per five calls on average. That is historical reference spend. The next approval request should confirm the exact model, authorize up to $5 for a five-question single-arm pilot at the harness's existing $1 per-run cap, and use the pilot to estimate the separate full run. If the exact recorded Sonnet model is unavailable, propose a clean 80-question reference on an available model and its cost before any model calls. No paid evaluation ran. Staging ingress and telemetry access still need verification.

## Cleanup

The final browser replay exited 0. Teardown removed its containers, network and volumes. Product files remain identical to the pinned candidate.
