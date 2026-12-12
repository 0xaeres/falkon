#!/bin/sh
# Two-user closed-beta browser smoke on a disposable Compose project: production images, beta mode, fake model.
# Needs PLAYWRIGHT_CORE_MODULE and CHROMIUM_EXECUTABLE_PATH (see baseline.md); never reads an operator .env.
set -eu
root=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
for command in docker node git curl pnpm; do command -v "$command" >/dev/null 2>&1 || { echo "missing $command" >&2; exit 1; }; done
: "${PLAYWRIGHT_CORE_MODULE:?}" "${CHROMIUM_EXECUTABLE_PATH:?}"
ui_port=${BETA_UI_PORT:-3421} api_port=${BETA_API_PORT:-3422} admin_port=${BETA_ADMIN_PORT:-3423} control_port=${BETA_CONTROL_PORT:-3424}
temp=$(mktemp -d)
project="falkon-beta-smoke-$$"
compose() { docker compose -p "$project" -f "$temp/compose.json" "$@"; }
cleanup() {
    code=$?
    trap - EXIT HUP INT TERM
    if [ -f "$temp/compose.json" ]; then
        [ "$code" -eq 0 ] || compose logs --tail=100 >&2 || :
        compose down -v --remove-orphans >/dev/null 2>&1 && echo "PASS teardown" || { echo "FAIL teardown" >&2; code=1; }
    fi
    rm -rf "$temp"
    exit "$code"
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM
admin_token=$(node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))")
auth_secret=$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")
sh "$root/tests/fixtures/build.sh" "$temp" >/dev/null
cp "$root/apps/api/src/engine/ask/fakeOpenAi.ts" "$temp/fakeOpenAi.ts"
cat > "$temp/run-fake-api.ts" <<'TS'
import http from "node:http";
import { fakeOpenAi } from "./fakeOpenAi.ts";
async function main() {
  const fake = await fakeOpenAi([{ text: "<!--answer-->\nThe scripted fixture response is stable." }], "Fixture beta");
  const control = http.createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/play") return void res.writeHead(404).end();
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    fake.play(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    res.writeHead(204).end();
  });
  await new Promise<void>((resolve) => control.listen(4011, "0.0.0.0", resolve));
  process.env.LLM_BASE_URL = fake.url;
  await import("/app/apps/api/dist/main.js");
}
void main();
TS
ADMIN_TOKEN="$admin_token" AUTH_SECRET="$auth_secret" node - "$root" "$temp" "$api_port" "$admin_port" "$ui_port" "$control_port" <<'JS'
const fs = require('node:fs');
const [root, temp, apiPort, adminPort, uiPort, controlPort] = process.argv.slice(2);
const env = { DATABASE_URL: 'postgresql://falkon:falkon@postgres:5432/falkon', REDIS_URL: 'redis://redis:6379', DATA_DIR: '/data', CONFIG_PATH: '/fixtures/config.json', ZOEKT_URL: 'http://zoekt:6070', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*' };
const app = { image: 'falkon-smoke-app', pull_policy: 'never', environment: env, volumes: ['data:/data', `${temp}:/fixtures:ro`] };
const compose = { services: {
  postgres: { image: 'postgres:17-alpine', environment: { POSTGRES_USER: 'falkon', POSTGRES_PASSWORD: 'falkon', POSTGRES_DB: 'falkon' }, volumes: ['pgdata:/var/lib/postgresql/data'], healthcheck: { test: ['CMD-SHELL', 'pg_isready -U falkon'], interval: '3s', retries: 30 } },
  redis: { image: 'redis:7-alpine', healthcheck: { test: ['CMD', 'redis-cli', 'ping'], interval: '3s', retries: 30 } },
  backend: { ...app, build: { context: root, dockerfile: 'docker/Dockerfile' }, command: ['sh', '-c', 'pnpm --filter @falkon/db push && pnpm --filter @falkon/backend start'], depends_on: { postgres: { condition: 'service_healthy' }, redis: { condition: 'service_healthy' } } },
  zoekt: { ...app, command: ['zoekt-webserver', '-index', '/data/index', '-rpc', '-listen', ':6070'], depends_on: ['backend'] },
  api: { ...app, environment: { ...env, API_HOST: '0.0.0.0', API_ADMIN_HOST: '0.0.0.0', AUTH_MODE: 'none', ADMIN_TOKEN: process.env.ADMIN_TOKEN,
      LLM_API_KEY: 'fixture-only', LLM_MODEL: 'fixture-fake', API_ALLOWED_HOSTS: 'api',
      FALKON_BETA_PRODUCT: 'fixtures', BETTER_AUTH_URL: `http://localhost:${uiPort}`, BETTER_AUTH_SECRET: process.env.AUTH_SECRET },
    command: ['sh', '-c', 'pnpm --filter @falkon/api exec tsx /fixtures/run-fake-api.ts'],
    ports: [`127.0.0.1:${apiPort}:3001`, `127.0.0.1:${adminPort}:3002`, `127.0.0.1:${controlPort}:4011`], depends_on: ['backend', 'zoekt'] },
  // Beta UI per the README override: no data mount, no engine admin token.
  ui: { image: 'falkon-smoke-app', pull_policy: 'never', environment: { PORT: '3000', HOSTNAME: '0.0.0.0', ENGINE_URL: 'http://api:3002', ENGINE_ADMIN_TOKEN: '', AUTH_MODE: 'none', FALKON_BETA_PRODUCT: 'fixtures' },
    command: ['node', 'apps/ui/.next/standalone/apps/ui/server.js'], ports: [`127.0.0.1:${uiPort}:3000`], depends_on: ['api'] }
}, volumes: { pgdata: {}, data: {} } };
fs.writeFileSync(`${temp}/compose.json`, JSON.stringify(compose));
JS
compose up -d --build >/dev/null
deadline=$(( $(date +%s) + 300 ))
until compose exec -T backend pnpm --filter @falkon/backend exec tsx ../../scripts/seed-product.ts fixtures Fixtures fixtures.test/atlas fixtures.test/ledger fixtures.test/worker fixtures.test/archive >/dev/null 2>&1; do
    [ "$(date +%s)" -lt "$deadline" ] || { echo "FAIL seed" >&2; exit 1; }
    sleep 2
done
echo "PASS stack-up"
BETA_PROJECT="$project" BETA_COMPOSE_FILE="$temp/compose.json" BETA_TEMP="$temp" BETA_ADMIN_TOKEN="$admin_token" \
BETA_UI="http://localhost:$ui_port" BETA_ADMIN="http://127.0.0.1:$admin_port" BETA_CONTROL="http://127.0.0.1:$control_port" \
    node "$root/.scratch/closed-beta/browser-beta-smoke.mjs"
