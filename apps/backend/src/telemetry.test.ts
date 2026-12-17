import assert from "node:assert/strict";
import { test } from "node:test";
import { withJobTraceparent } from "@falkon/shared";
import { ScanStatus } from "@falkon/db";
import { indexingFailures, jobData, metrics, runKnowledgeJob, traceJob, tracing } from "./telemetry";

test("a FAILED knowledge scan increments the failure metric and completes its job", async () => {
  const result = { status: ScanStatus.FAILED, scanId: 124, knowledgeRepoId: 456, needsIndex: false };
  const returned = await runKnowledgeJob({ repoId: 789, manual: true }, async () => result);
  assert.equal(returned, result);
  assert.match(await metrics.metrics(), /falkon_kb_scan_failures_total 1/);
});

test("a worker continues the job's trace and propagates it to a follow-up", async () => {
  const traceId = "aabbccddeeff00112233445566778899";
  const parent = "1122334455667788";
  const worker = traceJob("repo-index", async () => withJobTraceparent({ repoId: 789 }));
  const child = await worker({ id: "test-job", data: { traceparent: `00-${traceId}-${parent}-01` } });
  assert.match(child.traceparent!, new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));
  assert.notEqual(child.traceparent!.split("-")[2], parent);
});

test("an indexing failure is exposed under the agreed metric name", async () => {
  indexingFailures.inc();
  assert.match(await metrics.metrics(), /^falkon_index_failures_total 1$/m);
});

test("a job enqueued after a payload-free handoff starts a fresh trace", async () => {
  const apiTrace = tracing.tracer.startActiveSpan("api.request", (span) => {
    try { return span.spanContext().traceId; } finally { span.end(); }
  });
  const data = jobData({ repoId: 789 });
  const worker = traceJob("repo-index", async () => withJobTraceparent({ repoId: 789 }));
  const child = await worker({ data });
  assert.ok("traceparent" in data && data.traceparent);
  assert.equal(child.traceparent?.split("-")[1], data.traceparent.split("-")[1]);
  assert.notEqual(child.traceparent?.split("-")[1], apiTrace);
});
