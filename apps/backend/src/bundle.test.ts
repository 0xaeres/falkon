import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const backend = fileURLToPath(new URL("..", import.meta.url));

test("the bundle runs under plain node, loads the config schema and pulls in no tsx or esbuild", { timeout: 60_000 }, async (t) => {
  // Under node_modules so bare imports resolve the way they do from apps/backend/dist.
  fs.mkdirSync(path.join(backend, "node_modules/.cache"), { recursive: true });
  const out = fs.mkdtempSync(path.join(backend, "node_modules/.cache/bundle-test-"));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  execFileSync(process.execPath, ["build.mjs", out], { cwd: backend, stdio: "pipe" });

  for (const file of fs.readdirSync(out, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".js"))) {
    assert.doesNotMatch(fs.readFileSync(path.join(out, file), "utf8"), /(\bfrom\s*|\bimport\(|\brequire\()\s*["'](tsx|esbuild)["'/]/, file);
  }

  // Starts the bundle on a config and waits for a line of its log. Nothing listens on port 1.
  const startUntil = async (configText: string, expected: string, extraEnv: Record<string, string> = {}) => {
    const config = path.join(out, "config.json");
    fs.writeFileSync(config, configText);
    const child = spawn(process.execPath, [path.join(out, "index.js")], {
      cwd: backend,
      env: { PATH: process.env.PATH, CONFIG_PATH: config, DATA_DIR: out, DATABASE_URL: "postgresql://x:x@127.0.0.1:1/x", REDIS_URL: "redis://127.0.0.1:1", ...extraEnv },
    });
    t.after(() => child.kill("SIGKILL"));
    let log = "";
    await new Promise<void>((resolve, reject) => {
      const read = (chunk: Buffer) => {
        log += chunk;
        if (log.includes(expected)) resolve();
      };
      child.stdout.on("data", read);
      child.stderr.on("data", read);
      child.on("exit", (code) => reject(new Error(`bundle exited ${code}:\n${log}`)));
    });
    child.kill("SIGKILL");
  };

  // An unknown key is only named if the JSON schema was found and compiled.
  await startUntil('{"bogus":1}', "has unknown key 'bogus'");
  // The Secret Manager client loads on first use and reads files beside itself. A missing credentials file fails it offline.
  await startUntil(
    JSON.stringify({ environmentOverrides: { X: { type: "token", value: { googleCloudSecret: "projects/p/secrets/s/versions/1" } } } }),
    // Google's own diagnostic: the client was constructed and got as far as reading the credentials.
    `Failed to access Google Cloud secret projects/p/secrets/s/versions/1: The file at ${path.join(out, "missing.json")} does not exist`,
    { GOOGLE_APPLICATION_CREDENTIALS: path.join(out, "missing.json") },
  );
});
