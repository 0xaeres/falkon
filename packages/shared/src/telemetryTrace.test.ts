import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { context, ROOT_CONTEXT, SpanStatusCode, trace } from "@opentelemetry/api";
import { createMetrics } from "./telemetry/metrics";
import {
  extractTraceparent, injectTraceparent, readJobTraceparent, setupTracer, withJobTraceparent,
} from "./telemetry/trace";

const traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

test("W3C traceparent round-trips through headers and serialized job data", () => {
  const parent = extractTraceparent({ Traceparent: traceparent });
  assert.deepEqual(trace.getSpanContext(parent), {
    traceId: "4bf92f3577b34da6a3ce929d0e0e4736", spanId: "00f067aa0ba902b7", traceFlags: 1, isRemote: true,
  });
  const headers: Record<string, string> = { Traceparent: "stale" };
  injectTraceparent(headers, parent);
  assert.deepEqual(headers, { traceparent });
  const data = { job: "sync" };
  const carried = JSON.parse(JSON.stringify(withJobTraceparent(data, parent)));
  assert.deepEqual(carried, { job: "sync", traceparent });
  assert.deepEqual(data, { job: "sync" });
  assert.deepEqual(trace.getSpanContext(readJobTraceparent(carried)), trace.getSpanContext(parent));
});

test("invalid or ambiguous traceparents start with no remote parent", () => {
  for (const invalid of [
    "junk", traceparent.toUpperCase(), traceparent + "-extra", traceparent.replace(/^00/, "ff"),
    traceparent.replace(/4bf92f3577b34da6a3ce929d0e0e4736/, "0".repeat(32)),
    traceparent.replace(/00f067aa0ba902b7/, "0".repeat(16)),
    [traceparent, traceparent],
  ]) {
    assert.equal(extractTraceparent({ traceparent: invalid }), ROOT_CONTEXT);
    assert.equal(readJobTraceparent({ traceparent: invalid }), ROOT_CONTEXT);
  }
  assert.equal(readJobTraceparent({ traceparent: [123] }), ROOT_CONTEXT);
  const plainJob = { job: "sync" };
  assert.equal(readJobTraceparent(plainJob), ROOT_CONTEXT);
  const stale = { job: "sync", traceparent };
  assert.deepEqual(withJobTraceparent(stale, ROOT_CONTEXT), { job: "sync" });
});

test("the active context survives async work and is restored afterward", async () => {
  const { tracer, shutdown } = setupTracer({ service: "backend", metrics: createMetrics() });
  try {
    const parent = extractTraceparent({ traceparent });
    await tracer.startActiveSpan("sync", {}, parent, async (span) => {
      try {
        await Promise.resolve();
        assert.equal(trace.getSpan(context.active()), span);
        assert.equal(span.spanContext().traceId, trace.getSpanContext(parent)?.traceId);
      } finally {
        span.end();
      }
    });
    assert.equal(trace.getSpan(context.active()), undefined);
  } finally {
    await shutdown();
  }
});

test("OTLP HTTP batches spans and counts a collector failure without rejecting shutdown", async (t) => {
  const requests: { path: string | undefined; payload: string }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ path: req.url, payload: Buffer.concat(chunks).toString() });
    res.writeHead(requests.length === 1 ? 200 : 403, { "Content-Type": "application/json" });
    res.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const metrics = createMetrics();
  const { tracer, flush, shutdown } = setupTracer({
    service: "backend", metrics, endpoint: `http://127.0.0.1:${address.port}/v1/traces`,
  });
  t.after(shutdown);

  const span = tracer.startSpan("sync", { attributes: { component: "index", detail: "token=fake-trace-token" } });
  span.setStatus({ code: SpanStatusCode.ERROR, message: "internal-status-message" });
  span.addEvent("chat", { content: "internal-chat-content" });
  span.end();
  tracer.startSpan("index").end();
  for (let i = 0; i < 62; i++) tracer.startSpan("index").end();
  assert.equal(requests.length, 0);
  await flush();
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.path, "/v1/traces");
  assert.match(requests[0]!.payload, /"name":"sync"/);
  assert.match(requests[0]!.payload, /"name":"index"/);
  assert.match(requests[0]!.payload, /"key":"service.name","value":\{"stringValue":"backend"\}/);

  assert.doesNotMatch(requests[0]!.payload, /fake-trace-token|internal-status-message|internal-chat-content/);
  assert.match(requests[0]!.payload, /"key":"component","value":\{"stringValue":"index"\}/);

  tracer.startSpan("sync").end();
  await shutdown();
  assert.equal(requests.length, 2);
  assert.match(await metrics.metrics(), /falkon_trace_export_failures_total\{service="backend"\} 1/);
});
