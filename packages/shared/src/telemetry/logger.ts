import { write } from "node:fs";
import { trace } from "@opentelemetry/api";
import { createExportQueue } from "./queue";
import { createTelemetryScrubber } from "./scrub";

type Severity = "debug" | "info" | "warn" | "error";

async function writeLine(line: Buffer, signal: AbortSignal) {
  let offset = 0;
  while (offset < line.length) {
    signal.throwIfAborted();
    offset += await new Promise<number>((resolve, reject) => {
      write(process.stdout.fd, line, offset, line.length - offset, null, (error, written) => {
        if (error || written === 0) reject(error);
        else resolve(written);
      });
    });
  }
}

export function createTelemetryLogger(service: string, secrets?: readonly string[], timeoutMs?: number) {
  const scrub = createTelemetryScrubber(secrets);
  const queue = createExportQueue(64, writeLine, timeoutMs);
  return {
    log(severity: Severity, event: string, fields?: Readonly<Record<string, unknown>>) {
      try {
        const span = trace.getActiveSpan()?.spanContext();
        const record = scrub({
          timestamp: new Date().toISOString(),
          severity,
          service,
          event,
          ...(span && { traceId: span.traceId }),
          fields,
        });
        queue.enqueue(Buffer.from(JSON.stringify(record) + "\n"));
      } catch {
        // A malformed record must not interrupt application work.
      }
    },
    get dropped() { return queue.dropped; },
    get timedOut() { return queue.timedOut; },
    flush: queue.flush,
  };
}
