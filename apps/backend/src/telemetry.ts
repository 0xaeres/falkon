import { ScanStatus } from "@falkon/db";
import { createMetrics, createTelemetryLogger, readJobTraceparent, scrubTelemetry, setupTracer, withJobTraceparent } from "@falkon/shared";
import type { ScanResult, runKnowledgeScan } from "./kb/scan";

export const metrics = createMetrics();
export const logger = createTelemetryLogger("backend");
export const tracing = setupTracer({ service: "backend", metrics, endpoint: process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT });

export const syncOutcomes = metrics.counter({
  name: "falkon_sync_outcomes_total", help: "Repository synchronization outcomes",
  labels: { outcome: ["changed", "unchanged", "failed"] },
});
export const indexingFailures = metrics.counter({ name: "falkon_index_failures_total", help: "Failed repository indexing attempts" });
const scanFailures = metrics.counter({ name: "falkon_kb_scan_failures_total", help: "Failed knowledge base scans" });

export function jobData<T extends object>(data: T) {
  try {
    const existing = withJobTraceparent(data);
    if (existing.traceparent) return existing;
    return tracing.tracer.startActiveSpan("queue.enqueue", (span) => {
      try { return withJobTraceparent(data); } finally { span.end(); }
    });
  } catch {
    return data;
  }
}

export function traceJob<T extends object, R>(
  component: string,
  process: (job: { data: T; id?: string }) => Promise<R>,
) {
  return async (job: { data: T; id?: string }): Promise<R> => {
    let entered = false;
    try {
      return await tracing.tracer.startActiveSpan("queue.process", {}, readJobTraceparent(job.data), async (span) => {
        entered = true;
        logger.log("info", "job.started", { component, jobId: job.id });
        try {
          const result = await process(job);
          logger.log("info", "job.completed", { component, jobId: job.id });
          return result;
        } catch (error) {
          const message = error instanceof Error ? `${error.name}: ${error.message}` : typeof error === "string" ? error : "Unknown error";
          let reason = String(scrubTelemetry(message)).slice(0, 200);
          // The logger scrubs again and can expand a redaction cut at the limit.
          while (String(scrubTelemetry(reason)).length > 200) reason = reason.slice(0, -1);
          logger.log("error", "job.failed", { component, jobId: job.id, reason });
          throw error;
        } finally {
          try {
            span.setAttribute("messaging.destination.name", component);
            span.end();
          } catch { /* Telemetry is best effort. */ }
        }
      });
    } catch (error) {
      if (entered) throw error;
      return process(job);
    }
  };
}

export async function runKnowledgeJob(
  job: { repoId: number; manual: boolean },
  scan: typeof runKnowledgeScan,
): Promise<ScanResult | undefined> {
  let result: ScanResult | undefined;
  try {
    result = await scan(job.repoId, { manual: job.manual, log: (message) => console.log(`[kb ${job.repoId}] ${message}`) });
  } catch (error) {
    scanFailures.inc();
    throw error;
  }
  if (result?.status === ScanStatus.FAILED) scanFailures.inc();
  if (result) logger.log(result.status === ScanStatus.FAILED ? "error" : "info", "kb.scan_finished", { status: result.status, scanId: result.scanId });
  return result;
}
