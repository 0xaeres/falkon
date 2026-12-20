import { AsyncResource } from "node:async_hooks";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { extractTraceparent } from "@falkon/shared";
import { logger, metrics, tracing } from "./runtime";

const betaRoutes = ["/ui/beta/session", "/ui/beta/notice", "/api/auth/register", "/api/auth/sign-in/email", "/api/auth/sign-out"];
const labels = {
  service: ["api"],
  route: [
    "/mcp/:product", "/metrics", ...betaRoutes,
    "/connections", "/connections/:id", "/connections/:id/token",
    "/connections/:id/repositories", "/connections/:id/repositories/:org/:name/branches",
    "/ui/products", ...[
      "", "/status", "/sync", "/agent-tools", "/search", "/events", "/knowledge",
      "/threads", "/threads/:id", "/threads/:id/messages", "/threads/:id/stream", "/threads/:id/stop",
    ].map((suffix) => "/ui/products/:slug" + suffix),
  ],
  outcome: ["success", "client_error", "server_error", "aborted"],
};
const routes = new Set(labels.route);
const requests = metrics.counter({ name: "falkon_http_requests_total", help: "Completed HTTP requests", labels });
const duration = metrics.histogram({
  name: "falkon_http_request_duration_seconds", help: "HTTP time through response completion", labels,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600],
});

export const isMetricsPath = (url = "") => /^\/metrics\/?(?:\?|$)/i.test(url);

export function instrumentHttp(app: INestApplication, admin = false) {
  app.use((req: IncomingMessage & { route?: { path?: string } }, res: ServerResponse, next: () => void) => {
    const started = performance.now();
    let entered = false;
    try {
      tracing.tracer.startActiveSpan("http.request", {}, extractTraceparent(req.headers), (span) => {
        res.once("close", AsyncResource.bind(() => {
          try {
            const path = req.route?.path ?? (admin && isMetricsPath(req.url) ? "/metrics" : "");
            const betaPath = admin ? req.url?.split("?", 1)[0] : undefined;
            const route = routes.has(path) ? path : betaPath && betaRoutes.includes(betaPath) ? betaPath : "other";
            const outcome = !res.writableFinished ? "aborted" : res.statusCode >= 500 ? "server_error" : res.statusCode >= 400 ? "client_error" : "success";
            const elapsed = (performance.now() - started) / 1000;
            const tags = { service: "api", route, outcome };
            requests.inc(tags);
            duration.observe(tags, elapsed);
            span.setAttributes({ "http.route": route, "http.response.status_code": res.statusCode, "falkon.outcome": outcome });
            logger.log(outcome === "server_error" ? "error" : "info", "http.request", { route, outcome, status: res.statusCode, durationMs: elapsed * 1000 });
          } catch {
            // Observation must not affect response completion.
          } finally {
            try { span.end(); } catch { /* Telemetry is best effort. */ }
          }
        }));
        entered = true;
        next();
      });
    } catch (error) {
      if (entered) throw error;
      next();
    }
  });
}
