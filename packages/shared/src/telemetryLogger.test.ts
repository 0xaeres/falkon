import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";

test("stdout contains one scrubbed JSON line per event, with trace ID only when active", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [
    "--import", "tsx", "--input-type=module", "-e", `
      import { createMetrics, createTelemetryLogger, setupTracer } from "./src/index.ts";
      const { tracer, shutdown } = setupTracer({ service: "backend", metrics: createMetrics() });
      const logger = createTelemetryLogger("service-secret", ["service-secret", "event-secret"]);
      let traceId;
      tracer.startActiveSpan("sync", (span) => {
        traceId = span.spanContext().traceId;
        logger.log("info", "event-secret\\nfollowup", { authorization: "fake-auth", detail: "token=fake-token", traceId: "forged" });
        span.end();
      });
      logger.log("warn", "idle", { expectedTraceId: traceId });
      await logger.flush(500);
      await shutdown();
    `,
  ], { timeout: 5_000 });
  const lines = stdout.trimEnd().split("\n");
  assert.equal(lines.length, 2);
  const [traced, idle] = lines.map((line) => JSON.parse(line));
  assert.ok(Number.isFinite(Date.parse(traced.timestamp)));
  assert.equal(traced.severity, "info");
  assert.equal(traced.service, "[REDACTED]");
  assert.equal(traced.event, "[REDACTED]\nfollowup");
  assert.match(traced.traceId, /^[a-f0-9]{32}$/);
  assert.equal(traced.traceId, idle.fields.expectedTraceId);
  assert.equal(idle.traceId, undefined);
  assert.doesNotMatch(stdout, /service-secret|event-secret|fake-auth|fake-token/);
});

test("stalled and EAGAIN stdout writes count as dropped and later lines still export", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [
    "--import", "tsx", "--input-type=module", "-e", `
      import assert from "node:assert/strict";
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      const write = fs.write;
      let completeStalledWrite;
      let writes = 0;
      fs.write = (...args) => {
        if (++writes === 1) {
          completeStalledWrite = args.at(-1);
          return;
        }
        if (writes === 2) {
          const error = Object.assign(new Error("stdout busy"), { code: "EAGAIN" });
          queueMicrotask(() => args.at(-1)(error, 0));
          return;
        }
        write(...args);
      };
      syncBuiltinESMExports();
      const { createTelemetryLogger } = await import("./src/telemetry/logger.ts");
      const logger = createTelemetryLogger("backend", [], 20);
      logger.log("debug", "stalled");
      logger.log("info", "busy");
      logger.log("error", "delivered");
      assert.equal(await logger.flush(300), true);
      assert.equal(logger.timedOut, 1);
      assert.equal(logger.dropped, 2);
      completeStalledWrite(null, 1);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(writes, 3);
    `,
  ], { timeout: 5_000 });
  assert.equal(JSON.parse(stdout).event, "delivered");
});
