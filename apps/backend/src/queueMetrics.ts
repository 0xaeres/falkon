import { createServer } from "node:http";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { logger, metrics } from "./telemetry";

const states = ["wait", "paused", "active", "delayed", "prioritized", "waiting-children"] as const;
type QueueSample = {
  name: string;
  getJobCounts(...types: (typeof states)[number][]): Promise<Record<string, number>>;
  getJobs(types: (typeof states)[number][], start: number, end: number, asc: boolean): Promise<{ timestamp: number }[]>;
};

export function queueMetrics(components: readonly string[]) {
  const samples = new Map<string, { depth: number; age: number }>();
  let outage = false;
  return {
    async poll(queues: readonly QueueSample[] | undefined, now = Date.now()) {
      let healthy = queues !== undefined;
      if (!queues) samples.clear();
      await Promise.all((queues ?? []).map(async (queue) => {
        if (!components.includes(queue.name)) return;
        try {
          const [counts, [waiting], [active]] = await Promise.all([
            queue.getJobCounts(...states),
            queue.getJobs(["wait"], 0, 0, true),
            queue.getJobs(["active"], 0, 0, true),
          ]);
          const depth = states.reduce((total, state) => total + (counts[state] ?? 0), 0);
          // Age uses the oldest waiting or active head. Delayed jobs only contribute to depth.
          const oldest = Math.min(now, waiting?.timestamp ?? now, active?.timestamp ?? now);
          samples.set(queue.name, { depth, age: (now - oldest) / 1000 });
        } catch {
          samples.delete(queue.name);
          healthy = false;
        }
      }));
      if (!healthy && !outage) logger.log("warn", "queue.poll_failed");
      if (healthy && outage) logger.log("info", "queue.poll_recovered");
      outage = !healthy;
      return healthy;
    },
    exposition() {
      return [
        "# HELP falkon_queue_depth Pending and active BullMQ jobs",
        "# TYPE falkon_queue_depth gauge",
        ...[...samples].map(([component, { depth }]) => `falkon_queue_depth{component="${component}"} ${depth}`),
        "# HELP falkon_queue_oldest_job_age_seconds Age of the oldest sampled waiting or active BullMQ job",
        "# TYPE falkon_queue_oldest_job_age_seconds gauge",
        ...[...samples].map(([component, { age }]) => `falkon_queue_oldest_job_age_seconds{component="${component}"} ${age}`),
        "",
      ].join("\n");
    },
  };
}

export function startMetricsListener(port: string | undefined, redisUrl: string, components: readonly string[]) {
  if (!port) return;
  const listenPort = Number(port);
  if (!Number.isInteger(listenPort) || listenPort < 1 || listenPort > 65_535) {
    logger.log("warn", "metrics.invalid_port");
    return;
  }
  const samples = queueMetrics(components);
  const server = createServer(async (req, res) => {
    if (req.method !== "GET" || req.url !== "/metrics") return void res.writeHead(404).end();
    try {
      const body = (await metrics.metrics()) + "\n" + samples.exposition();
      res.writeHead(200, { "content-type": metrics.contentType }).end(body);
    } catch {
      logger.log("warn", "metrics.scrape_failed");
      res.writeHead(503).end();
    }
  });
  let connection: Redis | undefined;
  let queues: Queue[] = [];
  let timer: NodeJS.Timeout | undefined;
  let startupTimer: NodeJS.Timeout | undefined;
  let stopped = false;
  const closeQueues = async () => {
    const closing = queues;
    queues = [];
    await Promise.allSettled(closing.map((queue) => queue.close()));
  };
  const stop = async () => {
    stopped = true;
    clearTimeout(startupTimer);
    clearInterval(timer);
    server.close();
    await closeQueues();
    connection?.disconnect();
  };
  server.on("error", () => {
    logger.log("warn", "metrics.listener_failed", { port: listenPort });
    void stop();
  });
  server.listen(listenPort, process.env.BACKEND_METRICS_HOST || "127.0.0.1", () => {
    if (stopped) return;
    let running = false;
    try {
      connection = new Redis(redisUrl, { enableOfflineQueue: false, maxRetriesPerRequest: 0, commandTimeout: 2_000, connectTimeout: 2_000 });
      connection.on("error", () => {});
      const client = connection;
      const poll = async () => {
        if (running || stopped) return;
        running = true;
        try {
          if (client.status !== "ready") {
            await samples.poll(undefined);
            return;
          }
          // BullMQ runs INFO during initialization; an early failure poisons its client promise.
          if (queues.length === 0) {
            for (const component of components) {
              const queue = new Queue(component, { connection: client, skipMetasUpdate: true });
              queue.on("error", () => {});
              queues.push(queue);
            }
          }
          if (!await samples.poll(queues)) await closeQueues();
        } catch {
          await samples.poll(undefined);
          await closeQueues();
        } finally {
          running = false;
        }
      };
      client.on("ready", () => {
        clearTimeout(startupTimer);
        void poll();
      });
      if (client.status === "ready") void poll();
      else startupTimer = setTimeout(poll, 2_000).unref();
      timer = setInterval(poll, 15_000).unref();
      logger.log("info", "metrics.listening", { port: listenPort });
    } catch {
      logger.log("warn", "queue.poll_setup_failed");
      connection?.disconnect();
    }
  });
  server.unref();
  return stop;
}
