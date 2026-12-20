import assert from "node:assert/strict";
import { test } from "node:test";
import { createMetrics } from "./telemetry/metrics";

test("counter and histogram collapse unknown label values to other", async () => {
  const metrics = createMetrics();
  const requests = metrics.counter({ name: "requests_total", help: "Requests", labels: { route: ["/health"] } });
  const duration = metrics.histogram({ name: "request_seconds", help: "Duration", labels: { route: ["/health"] } });
  requests.inc({ route: "/health" });
  requests.inc({ route: "/repo/private", traceId: "private-trace" });
  duration.observe({ route: "/repo/private" }, 0.1);

  const output = await metrics.metrics();
  assert.match(output, /requests_total\{route="\/health"\} 1/);
  assert.match(output, /requests_total\{route="other"\} 1/);
  assert.match(output, /request_seconds_count\{route="other"\} 1/);
  assert.doesNotMatch(output, /private|traceId/);
});

test("disallowed label names throw when defining metrics", () => {
  const metrics = createMetrics();
  for (const label of ["user", "repo", "threadId", "traceId", "constructor"]) {
    const definition = { name: "invalid", help: "Invalid", labels: { [label]: ["one"] } };
    assert.throws(() => metrics.counter(definition), /Unsupported metric label/);
    assert.throws(() => metrics.histogram(definition), /Unsupported metric label/);
  }
});

test("counter and histogram updates contain label access errors", async () => {
  const metrics = createMetrics();
  const labels = { route: ["/health"] };
  const requests = metrics.counter({ name: "requests_total", help: "Requests", labels });
  const duration = metrics.histogram({ name: "request_seconds", help: "Duration", labels });
  const badLabels = { get route(): string { throw new Error("label unavailable"); } };

  assert.doesNotThrow(() => requests.inc(badLabels));
  assert.doesNotThrow(() => duration.observe(badLabels, 0.1));
  requests.inc({ route: "/health" });
  duration.observe({ route: "/health" }, 0.1);
  const output = await metrics.metrics();
  assert.match(output, /requests_total\{route="\/health"\} 1/);
  assert.match(output, /request_seconds_count\{route="\/health"\} 1/);
});

test("counter and histogram definitions allow at most 64 values per label", () => {
  const metrics = createMetrics();
  const values = Array.from({ length: 64 }, (_, i) => `route-${i}`);
  const definition = { name: "test_metric", help: "Test", labels: { route: [...values, "extra"] } };
  assert.throws(() => metrics.counter(definition), /at most 64/);
  assert.throws(() => metrics.histogram(definition), /at most 64/);
  assert.doesNotThrow(() => metrics.counter({ ...definition, labels: { route: values } }));
  assert.doesNotThrow(() => metrics.histogram({ ...definition, name: "test_histogram", labels: { route: values } }));
});
