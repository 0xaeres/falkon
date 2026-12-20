#!/bin/sh
# Print one trace from Tempo as JSON. Usage: scripts/obs-trace.sh <traceId>
docker compose -f docker-compose.yml -f observability/compose.yml --profile observability exec -T tempo \
  wget -qO- "http://127.0.0.1:3200/api/traces/$1" | jq .
