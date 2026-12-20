import { AsyncLocalStorage } from "node:async_hooks";
import { context, isSpanContextValid, ROOT_CONTEXT, trace } from "@opentelemetry/api";
import type { Context, ContextManager } from "@opentelemetry/api";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { BasicTracerProvider, BatchSpanProcessor } from "@opentelemetry/sdk-trace-base";
import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace-base";
import type { createMetrics } from "./metrics";
import { createTelemetryScrubber } from "./scrub";

type TraceHeaders = Readonly<Record<string, string | readonly string[] | undefined>>;
const TRACEPARENT = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(-[!-~]*)?$/;

function parseTraceparent(value: unknown, base: Context): Context {
  if (typeof value !== "string") return base;
  const match = TRACEPARENT.exec(value);
  if (!match) return base;

  const [, version, traceId, spanId, flags, extra] = match;
  if (version === "ff" || (version === "00" && extra) || value.includes(",")) return base;
  const parent = { traceId, spanId, traceFlags: parseInt(flags, 16), isRemote: true };
  return isSpanContextValid(parent) ? trace.setSpanContext(base, parent) : base;
}

export function injectTraceparent(headers: Record<string, string | undefined>, active = context.active()): void {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === "traceparent") delete headers[key];
  }
  const span = trace.getSpanContext(active);
  if (!span || !isSpanContextValid(span)) return;
  const flags = (span.traceFlags & 0xff).toString(16).padStart(2, "0");
  headers.traceparent = ["00", span.traceId, span.spanId, flags].join("-").toLowerCase();
}

export function extractTraceparent(headers: TraceHeaders, base = ROOT_CONTEXT): Context {
  let found = false;
  let value: TraceHeaders[string];
  for (const key in headers) {
    if (key.toLowerCase() !== "traceparent" || !Object.hasOwn(headers, key)) continue;
    if (found) return base;
    found = true;
    value = headers[key];
  }
  return parseTraceparent(Array.isArray(value) && value.length === 1 ? value[0] : value, base);
}

export function withJobTraceparent<T extends object>(data: T, active = context.active()) {
  const job: Omit<T, "traceparent"> & { traceparent?: string } = { ...data };
  injectTraceparent(job, active);
  return job;
}

export function readJobTraceparent(data: object, base = ROOT_CONTEXT): Context {
  return parseTraceparent(Object.getOwnPropertyDescriptor(data, "traceparent")?.value, base);
}

function ensureContextManager() {
  const probe = ROOT_CONTEXT.setValue(Symbol(), true);
  if (context.with(probe, () => context.active()) === probe) return;
  const storage = new AsyncLocalStorage<Context>();
  const manager: ContextManager = {
    active: () => storage.getStore() ?? ROOT_CONTEXT,
    with: (active, fn, receiver, ...args) => storage.run(active, () => fn.apply(receiver, args)),
    bind(active, target) {
      if (typeof target !== "function") return target;
      return function (this: unknown, ...args: unknown[]) {
        return storage.run(active, () => Reflect.apply(target, this, args));
      } as typeof target;
    },
    enable() { return this; },
    disable() { storage.disable(); return this; },
  };
  context.setGlobalContextManager(manager);
}

type TracerSetup = {
  service: string;
  metrics: ReturnType<typeof createMetrics>;
  endpoint?: string;
  secrets?: readonly string[];
};

const BATCH_SIZE = 64;
const QUEUE_SIZE = 512;
const EXPORT_TIMEOUT_MS = 2_000;

/** Use fixed operation names and operational metadata for span attributes. */
export function setupTracer({ service, metrics, endpoint, secrets }: TracerSetup) {
  ensureContextManager();
  const scrub = createTelemetryScrubber(secrets);
  const safeService = String(scrub(service));
  const failures = metrics.counter({
    name: "falkon_trace_export_failures_total",
    help: "Failed OTLP trace exports",
    labels: { service: [safeService] },
  });
  const countFailure = () => failures.inc({ service: safeService });

  let exporter: OTLPTraceExporter | undefined;
  try {
    if (endpoint) exporter = new OTLPTraceExporter({
      url: endpoint,
      timeoutMillis: 1_500,
      concurrencyLimit: QUEUE_SIZE / BATCH_SIZE + 1,
    });
  } catch {
    countFailure();
  }

  const client = exporter;
  const spanProcessors = client ? [new BatchSpanProcessor({
    export(spans, done) {
      // The SDK can call export inline when a batch fills on span.end().
      queueMicrotask(() => {
        let finished = false;
        const finish = (failed: boolean) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          if (failed) countFailure();
          done({ code: 0 });
        };
        const timer = setTimeout(() => finish(true), EXPORT_TIMEOUT_MS);
        try {
          const resource = Object.create(spans[0]!.resource, {
            attributes: { value: { ...spans[0]!.resource.attributes, "service.name": safeService } },
          });
          const metadata = spans.map((span): ReadableSpan => Object.assign(Object.create(span), {
            resource,
            name: scrub(span.name),
            attributes: scrub(span.attributes),
            status: { code: span.status.code },
            links: span.links.map(({ context }) => ({ context })),
          }));
          client.export(metadata, (result) => finish(result.code !== 0));
        } catch {
          finish(true);
        }
      });
    },
    shutdown: () => client.shutdown(),
  } satisfies SpanExporter, {
    maxExportBatchSize: BATCH_SIZE,
    maxQueueSize: QUEUE_SIZE,
    scheduledDelayMillis: 1_000,
    exportTimeoutMillis: EXPORT_TIMEOUT_MS + 500,
  })] : [];

  const provider = new BasicTracerProvider({
    spanProcessors,
    spanLimits: { attributeCountLimit: 32, attributeValueLengthLimit: 1_024, eventCountLimit: 0, linkCountLimit: 16, attributePerLinkCountLimit: 0 },
  });
  return {
    tracer: provider.getTracer(safeService),
    async flush() {
      try {
        await provider.forceFlush();
        await client?.forceFlush();
      } catch {
        countFailure();
      }
    },
    async shutdown() {
      try {
        await provider.shutdown();
      } catch {
        countFailure();
      }
    },
  };
}
