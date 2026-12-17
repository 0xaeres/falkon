import { createMetrics, createTelemetryLogger, setupTracer } from "@falkon/shared/telemetry";

export const metrics = createMetrics();
export const logger = createTelemetryLogger("api");
export const tracing = setupTracer({ service: "api", metrics, endpoint: process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT });
