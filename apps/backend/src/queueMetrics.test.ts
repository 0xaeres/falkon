import assert from "node:assert/strict";
import { Server } from "node:http";
import { test, type TestContext } from "node:test";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { queueMetrics, startMetricsListener } from "./queueMetrics";
import { logger } from "./telemetry";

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

function fakeMetricsListener(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let server!: Server;
  let client!: Redis;
  t.mock.method(Server.prototype, "listen", function (this: Server, _port: number, _host: string, started: () => void) {
    server = this;
    started();
    return this;
  });
  t.mock.method(Redis.prototype, "connect", async function (this: Redis) {
    client = this;
    this.status = "connecting";
  });
  t.mock.method(Redis.prototype, "disconnect", function (this: Redis) {
    this.status = "end";
    this.emit("end");
  });
  const checkReady = () => {
    if (client.status !== "ready") throw new Error("Stream isn't writeable and enableOfflineQueue options is false");
  };
  const info = t.mock.method(Redis.prototype, "info", async () => {
    checkReady();
    return "redis_version:7.0.0\r\nmaxmemory_policy:noeviction\r\n";
  });
  const counts = t.mock.method(Queue.prototype, "getJobCounts", async function (this: Queue) {
    await this.waitUntilReady();
    checkReady();
    return { wait: 1 };
  });
  t.mock.method(Queue.prototype, "getJobs", async function (this: Queue) {
    await this.waitUntilReady();
    checkReady();
    return [];
  });
  const log = t.mock.method(logger, "log", () => {});
  const stop = startMetricsListener("9000", "redis://localhost", ["repo-index", "kb-scan"])!;
  t.after(stop);
  return {
    client,
    counts,
    info,
    stop,
    events: (severity: string, event: string) => log.mock.calls.filter(({ arguments: args }) => args[0] === severity && args[1] === event).length,
    async tick(ms: number) {
      t.mock.timers.tick(ms);
      await new Promise<void>((resolve) => setImmediate(resolve));
    },
    async scrape() {
      return new Promise<string>((resolve) => {
        server.emit("request", { method: "GET", url: "/metrics" }, {
          writeHead: () => ({ end: resolve }),
        });
      });
    },
  };
}

test("late Redis readiness enables queue gauges and logs recovery once", async (t) => {
  const listener = fakeMetricsListener(t);
  await listener.tick(2_000);
  assert.equal(listener.counts.mock.callCount(), 0);
  assert.doesNotMatch(await listener.scrape(), /component="repo-index"/);
  assert.equal(listener.events("warn", "queue.poll_failed"), 1);

  listener.client.status = "ready";
  listener.client.emit("ready");
  await listener.tick(15_000);
  assert.match(await listener.scrape(), /falkon_queue_depth\{component="repo-index"\} 1\n/);
  assert.match(await listener.scrape(), /falkon_queue_oldest_job_age_seconds\{component="kb-scan"\} 0\n/);
  await listener.tick(15_000);
  assert.equal(listener.events("info", "queue.poll_recovered"), 1);
  assert.equal(listener.events("warn", "queue.poll_failed"), 1);

  listener.client.status = "reconnecting";
  await listener.tick(15_000);
  await listener.tick(15_000);
  assert.doesNotMatch(await listener.scrape(), /component="repo-index"/);
  assert.equal(listener.events("warn", "queue.poll_failed"), 2);

  listener.client.status = "ready";
  listener.client.emit("ready");
  await listener.tick(0);
  assert.match(await listener.scrape(), /falkon_queue_depth\{component="repo-index"\} 1\n/);
  assert.equal(listener.events("info", "queue.poll_recovered"), 2);
});

test("a Redis outage skips all queues, warns once and stops polling at shutdown", async (t) => {
  const listener = fakeMetricsListener(t);
  assert.equal(listener.client.options.enableOfflineQueue, false);
  assert.equal(listener.client.options.commandTimeout, 2_000);
  assert.equal(listener.client.options.connectTimeout, 2_000);
  await listener.tick(2_000);
  for (let i = 0; i < 4; i++) await listener.tick(15_000);
  assert.equal(listener.events("warn", "queue.poll_failed"), 1);
  assert.equal(listener.events("info", "queue.poll_recovered"), 0);
  assert.equal(listener.counts.mock.callCount(), 0);
  assert.doesNotMatch(await listener.scrape(), /component="(?:repo-index|kb-scan)"/);

  await listener.stop();
  listener.client.status = "ready";
  listener.client.emit("ready");
  await listener.tick(30_000);
  assert.equal(listener.counts.mock.callCount(), 0);
  assert.equal(listener.events("warn", "queue.poll_failed"), 1);
});

test("a failed BullMQ initialization is retried on a later poll", async (t) => {
  const listener = fakeMetricsListener(t);
  listener.info.mock.mockImplementationOnce(async () => { throw new Error("INFO timed out"); });
  listener.client.status = "ready";
  listener.client.emit("ready");
  await listener.tick(0);
  assert.equal(listener.events("warn", "queue.poll_failed"), 1);
  assert.doesNotMatch(await listener.scrape(), /component="repo-index"/);

  await listener.tick(15_000);
  assert.match(await listener.scrape(), /falkon_queue_depth\{component="repo-index"\} 1\n/);
  assert.equal(listener.events("info", "queue.poll_recovered"), 1);
});
