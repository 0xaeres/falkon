import { Counter, Histogram, Registry } from "prom-client";

const allowedLabels = new Set(["service", "route", "outcome", "model", "component", "state"]);

type Labels = Readonly<Record<string, string | undefined>>;
type MetricDefinition = {
  name: string;
  help: string;
  labels?: Readonly<Record<string, readonly string[]>>;
};

function compileLabels(labels: MetricDefinition["labels"] = {}) {
  const entries = Object.entries(labels).map(([name, values]) => {
    if (!allowedLabels.has(name)) throw new Error(`Unsupported metric label: ${name}`);
    if (values.length > 64) throw new Error(`Metric label ${name} allows at most 64 values`);
    return { name, allowed: new Set(values) };
  });
  return {
    labelNames: entries.map(({ name }) => name),
    normalize(input: Labels) {
      const normalized: Record<string, string> = {};
      for (const { name, allowed } of entries) {
        const value = Object.hasOwn(input, name) ? input[name] : undefined;
        normalized[name] = value !== undefined && allowed.has(value) ? value : "other";
      }
      return normalized;
    },
  };
}

export function createMetrics() {
  const registry = new Registry();
  return {
    contentType: registry.contentType,
    metrics: () => registry.metrics(),
    counter({ name, help, labels }: MetricDefinition) {
      const { labelNames, normalize } = compileLabels(labels);
      const counter = new Counter({ name, help, labelNames, registers: [registry] });
      return {
        inc(labels: Labels = {}, value = 1) {
          try {
            if (Number.isFinite(value) && value >= 0) counter.inc(normalize(labels), value);
          } catch {
            // Metric updates must not interrupt application work.
          }
        },
      };
    },
    histogram({ name, help, labels, buckets }: MetricDefinition & { buckets?: number[] }) {
      const { labelNames, normalize } = compileLabels(labels);
      const histogram = new Histogram({ name, help, labelNames, ...(buckets && { buckets }), registers: [registry] });
      return {
        observe(labels: Labels, value: number) {
          try {
            if (Number.isFinite(value)) histogram.observe(normalize(labels), value);
          } catch {
            // Metric updates must not interrupt application work.
          }
        },
      };
    },
  };
}
