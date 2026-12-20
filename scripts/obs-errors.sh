#!/bin/sh
# Show warnings and errors from the running stack's structured JSON logs.
# Usage: scripts/obs-errors.sh [since] [service...]   e.g. scripts/obs-errors.sh 30m api backend
# Each line: time, severity, service, event, traceId (look the trace up with scripts/obs-trace.sh <traceId>).
since=${1:-1h}; [ $# -gt 0 ] && shift
[ $# -eq 0 ] && set -- api backend ui
docker compose logs --no-log-prefix --since "$since" "$@" 2>&1 |
  jq -R -r 'fromjson? | select(.severity == "error" or .severity == "warn")
    | [.timestamp, .severity, .service, .event, (.traceId // "-")] | @tsv'
