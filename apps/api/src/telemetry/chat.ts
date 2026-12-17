import type { ModelId } from "../../../../packages/shared/src/modelBreaker";
import { logger, metrics } from "./runtime";

export const streamDrops = metrics.counter({
  name: "falkon_chat_stream_drops_total", help: "Interrupted chat streams. disconnect and reader_timeout count per reader. buffer_limit and stream_error count per turn.",
  labels: { outcome: ["disconnect", "reader_timeout", "buffer_limit", "stream_error"] },
});
export const streamRecoveries = metrics.counter({ name: "falkon_chat_stream_recoveries_total", help: "Chat streams resumed from the live buffer" });
export const firstChunk = metrics.histogram({
  name: "falkon_chat_first_chunk_seconds", help: "Time until the first model stream chunk",
  buckets: [0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60],
});
const modelOutcomes = ["timeout", "provider_error", "error"];
const modelLabels = new Map<string, ModelId>();
let isClosed: ((model: ModelId) => boolean) | undefined;
let modelErrors: ReturnType<typeof metrics.counter> | undefined;

function modelLabel(model: ModelId) {
  return `${model.provider}/${model.model}`;
}

export function configureChatMetrics(models: readonly ModelId[], closed: (model: ModelId) => boolean) {
  // Retain the first configuration so reloading models cannot grow series for the life of this process.
  if (modelErrors) return;
  try {
    for (const model of models.slice(0, 64)) {
      const label = modelLabel(model);
      if (/^[a-zA-Z0-9_.:/@-]{1,128}$/.test(label)) modelLabels.set(label, { provider: model.provider, model: model.model });
    }
    modelErrors = metrics.counter({
      name: "falkon_llm_errors_total", help: "Model call errors",
      labels: { model: [...modelLabels.keys()], outcome: modelOutcomes },
    });
    isClosed = closed;
  } catch { /* Telemetry is best effort. */ }
}

export function modelBreakerExposition() {
  return [
    "# HELP falkon_breaker_open Model breaker state (0 closed, 1 open or half-open)",
    "# TYPE falkon_breaker_open gauge",
    ...[...modelLabels].map(([label, model]) => `falkon_breaker_open{model="${label}"} ${isClosed?.(model) ? 0 : 1}`),
    "",
  ].join("\n");
}

export function recordModelError(model: ModelId, outcome: "timeout" | "provider_error" | "error") {
  modelErrors?.inc({ model: modelLabel(model), outcome });
  logger.log("error", "model.call_failed", { outcome });
}

export const toolCalls = metrics.counter({ name: "falkon_tool_calls_total", help: "Executed chat tool calls" });
export const toolErrors = metrics.counter({ name: "falkon_tool_errors_total", help: "Failed chat tool calls" });
