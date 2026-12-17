import assert from "node:assert/strict";
import { Server } from "node:http";
import { test } from "node:test";
import { queueMetrics, startMetricsListener } from "./queueMetrics";

test("metrics binds to loopback unless BACKEND_METRICS_HOST overrides it", async (t) => {
  const originalHost = process.env.BACKEND_METRICS_HOST;
  t.after(() => {
    if (originalHost === undefined) delete process.env.BACKEND_METRICS_HOST;
    else process.env.BACKEND_METRICS_HOST = originalHost;
  });
  const bindings: unknown[][] = [];
  t.mock.method(Server.prototype, "listen", function (this: Server, ...args: unknown[]) {
    bindings.push(args);
    return this;
  });
  delete process.env.BACKEND_METRICS_HOST;
  await startMetricsListener("9000", "redis://localhost", [])?.();
  process.env.BACKEND_METRICS_HOST = "0.0.0.0";
  await startMetricsListener("9001", "redis://localhost", [])?.();
  assert.deepEqual(bindings.map((args) => args.slice(0, 2)), [[9000, "127.0.0.1"], [9001, "0.0.0.0"]]);
});

const now = 60_000;
function queue(name: string, jobs: Record<string, number>) {
  return {
    name,
    async getJobCounts() {
      return Object.fromEntries(Object.keys(jobs).map((state) => [state, 1]));
    },
    async getJobs(types: string[], start: number, end: number, asc: boolean) {
      assert.deepEqual([start, end, asc], [0, 0, true]);
      const state = types.find((type) => jobs[type] !== undefined);
      return state ? [{ timestamp: now - jobs[state]! * 1000 }] : [];
    },
  };
}

test("oldest job age compares the waiting and active heads", async () => {
  const samples = queueMetrics(["repo-index", "kb-scan"]);
  await samples.poll([
    queue("repo-index", { wait: 3, active: 8 }),
    queue("kb-scan", { wait: 9, active: 2 }),
  ], now);
  assert.match(samples.exposition(), /falkon_queue_oldest_job_age_seconds\{component="repo-index"\} 8\n/);
  assert.match(samples.exposition(), /falkon_queue_oldest_job_age_seconds\{component="kb-scan"\} 9\n/);
});

test("delayed jobs contribute depth but have no oldest job age", async () => {
  const samples = queueMetrics(["repo-index"]);
  await samples.poll([queue("repo-index", { delayed: 30 })], now);
  assert.match(samples.exposition(), /falkon_queue_depth\{component="repo-index"\} 1\n/);
  assert.match(samples.exposition(), /falkon_queue_oldest_job_age_seconds\{component="repo-index"\} 0\n/);
});

test("a failed queue poll drops both gauges only for the affected component until it recovers", async () => {
  const samples = queueMetrics(["repo-index", "kb-scan"]);
  const index = queue("repo-index", { wait: 3 });
  const scan = queue("kb-scan", { active: 8 });
  await samples.poll([index, scan], now);
  assert.match(samples.exposition(), /falkon_queue_depth\{component="repo-index"\} 1\n/);

  await samples.poll([{ ...index, async getJobCounts() { throw new Error("Redis unavailable"); } }, scan], now);
  assert.doesNotMatch(samples.exposition(), /component="repo-index"/);
  assert.match(samples.exposition(), /falkon_queue_oldest_job_age_seconds\{component="kb-scan"\} 8\n/);

  await samples.poll([index, scan], now);
  assert.match(samples.exposition(), /falkon_queue_oldest_job_age_seconds\{component="repo-index"\} 3\n/);
});
