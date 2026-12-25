import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const api = fileURLToPath(new URL("..", import.meta.url));

test("the bundle loads the Secret Manager client from node_modules, where it finds the files beside itself", { timeout: 60_000 }, (t) => {
  // Under node_modules so bare imports resolve the way they do from apps/api/dist.
  fs.mkdirSync(path.join(api, "node_modules/.cache"), { recursive: true });
  const out = fs.mkdtempSync(path.join(api, "node_modules/.cache/bundle-test-"));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  execFileSync(process.execPath, ["build.mjs", out], { cwd: api, stdio: "pipe" });

  // Runs the bundle's own import expression, in a file beside its chunks: bundled in, the client dies on `__dirname`.
  const chunks = path.join(out, "chunks");
  const imports = fs.readdirSync(chunks).filter((f) => f.endsWith(".js")).flatMap((f) => [...fs.readFileSync(path.join(chunks, f), "utf8").matchAll(/SecretManagerServiceClient(?:: \w+)? \} = await (import\("[^"]+"\)[^;]*);/g)].map((m) => m[1]!));
  assert.equal(imports.length, 1, "one place loads the client");
  fs.writeFileSync(path.join(chunks, "probe.mjs"), `const { SecretManagerServiceClient } = await ${imports[0]};\nnew SecretManagerServiceClient();\nconsole.log("constructed");\nprocess.exit(0);\n`);
  assert.equal(execFileSync(process.execPath, [path.join(chunks, "probe.mjs")], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), "constructed\n");
});
