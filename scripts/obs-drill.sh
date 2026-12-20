#!/bin/sh
# Print the staging runbook. Run the printed commands from the repository root.
cat <<'DRILL'
Use a disposable staging Product with a scratch repository and a test account.
Complete the README observability setup, including the internal Langfuse project.

1. Bring up the profile and open the dashboard.
   export BACKEND_METRICS_PORT=9464
   obs() {
     docker compose -f docker-compose.yml -f observability/compose.yml --profile observability "$@"
   }
   obs up -d --build
   Langfuse: http://127.0.0.1:3004
   Wait for the API and backend containers to be up. Record the UTC time for each step.

2. Send one successful Ask message through the test account at
   http://127.0.0.1:3100. Accept the beta capture notice if prompted.
   Use synthetic text, for example "Where is the entry point? Fake credential:
   Bearer synthetic-drill-token". Confirm a complete answer. Confirm the credential is redacted in the internal Langfuse project
   at http://127.0.0.1:3004 and message content stays out of operational telemetry.

3. Leave the scratch repository and its configuration unchanged. From the
   Product's Status page, click Sync now as the operator. Wait for "Already up
   to date. No new commits to index." and confirm the unchanged outcome:
   obs exec -T api wget -qO- --header "Authorization: Bearer $ADMIN_TOKEN" http://127.0.0.1:3002/metrics | grep falkon_sync_outcomes_total

4. Force a provider timeout with a temporary local provider that accepts the
   request and never sends headers:
   obs exec -d api node -e 'require("node:http").createServer(req => req.resume()).listen(3920, "127.0.0.1")'
   Insert this entry first in the staging config's models array so Ask uses it
   as the default. Preserve the old config so you can restore it after the turn.
   {"provider":"openai-compatible","model":"drill-timeout","baseUrl":"http://127.0.0.1:3920/v1"}
   Send one message in the chat from step 2. Wait for the model deadline (about 15 seconds for the chat title call; up to 10 minutes for the answer itself when the provider sends nothing) and
   run scripts/obs-errors.sh 10m api and the metrics query for falkon_llm_errors_total. Restore the original config and restart the API to stop
   the stub:
   obs restart api

5. Force a failed index job. In the disposable backend container, disable the
   indexer executable while preserving its mode for restoration:
   index_mode=$(obs exec -T backend stat -c %a /usr/local/bin/zoekt-git-index)
   obs exec -T backend chmod a-x /usr/local/bin/zoekt-git-index
   Push a new commit to the scratch repository and click Sync now. Wait for the
   repository to report FAILED and check scripts/obs-errors.sh 10m backend and falkon_index_failures_total.
   Restore the mode even if the test fails, then click Sync now to retry:
   obs exec -T backend chmod "$index_mode" /usr/local/bin/zoekt-git-index

6. For each event run scripts/obs-errors.sh 15m, copy the trace id of the matching
   line, and run scripts/obs-trace.sh <traceId> to open that trace from Tempo.

7. Check fail-open behavior. Stop the trace collector, repeat chat and sync,
   and push another scratch commit to verify indexing still completes. Start
   the collector again, even if the test fails.
   obs stop otel-collector
   obs start otel-collector
   When finished with the disposable deployment, run obs down to stop the stack.
DRILL
