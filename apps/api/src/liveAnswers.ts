import { AsyncResource } from "node:async_hooks";
import { streamDrops, streamRecoveries } from "./telemetry/chat";
import { logger } from "./telemetry/runtime";

// Answers being written (S21), kept apart from the request that started them: the turn runs to its end whoever is
// reading, a client that lost its connection reads it again from the first chunk, and only an explicit Stop ends it early.
// In memory: the turn runs in this process, so a buffer here lives exactly as long as the turn can.

export type LiveLimits = {
  /** Bytes one turn may buffer; past it the turn is stopped (a safety net: a real answer is far smaller). */
  maxBytes: number;
  /** Readers one turn serves at once; one more is refused with 429. */
  maxReaders: number;
  /** How long one reader may stay open; it is closed after that and the client resumes or reloads. */
  readerMs: number;
};
const DEFAULT_LIMITS: LiveLimits = { maxBytes: 8 << 20, maxReaders: 8, readerMs: 30 * 60_000 };

type Live = {
  chunks: Uint8Array[];
  bytes: number;
  readers: number;
  done: boolean;
  /** The turn ended in an error or was cut by a limit: readers fail instead of ending cleanly. */
  failed?: boolean;
  wake: Set<() => void>;
  stop: AbortController;
  headers?: Headers;
  ready: Promise<void>;
  recovered: () => void;
};

// A transport-level failure: the client sees the connection break, not a finished answer, and its watchdog resumes.
const interrupted = () => new Error("Answer stream interrupted");

export class LiveAnswers {
  private readonly live = new Map<string, Live>();
  private readonly limits: LiveLimits;

  constructor(limits: Partial<LiveLimits> = {}) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
  }

  /**
   * Starts a turn on `id`: `make` gets the turn's stop signal and returns its response, whose body is drained into a
   * buffer here until it ends (the turn's onFinish included); resolves to a reader of it. Undefined while a turn runs on `id`.
   */
  async start(
    id: string,
    make: (stop: AbortSignal) => Promise<Response>,
  ): Promise<Response | undefined> {
    if (this.live.has(id)) return undefined;
    const stop = new AbortController();
    const entry: Live = {
      chunks: [],
      bytes: 0,
      readers: 0,
      done: false,
      wake: new Set(),
      stop,
      ready: Promise.resolve(),
      recovered: AsyncResource.bind(() => logger.log("info", "chat.stream_recovered")),
    };
    this.live.set(id, entry);
    let response: Response;
    try {
      const pending = make(stop.signal);
      // A resume that arrives while the turn is still starting waits for its headers rather than seeing "nothing running".
      entry.ready = pending.then(
        () => undefined,
        () => undefined,
      );
      response = await pending;
    } catch (e) {
      this.live.delete(id);
      throw e;
    }
    entry.headers = response.headers;
    void this.drain(id, entry, response.body!);
    return this.read(id, false);
  }

  /** The running turn on `id` from its first chunk, or undefined when none runs. */
  async read(id: string, resume = true): Promise<Response | undefined> {
    const entry = this.live.get(id);
    await entry?.ready;
    if (!entry?.headers) return undefined;
    if (entry.readers >= this.limits.maxReaders)
      return Response.json(
        { error: "Too many readers on this answer. Try again." },
        { status: 429, headers: { "retry-after": "5" } },
      );
    if (resume) {
      streamRecoveries.inc();
      entry.recovered();
    }
    entry.readers++;
    let next = 0;
    let waiting: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    // Idempotent: counts the reader out, clears its timer and settles a pull still waiting for a chunk.
    const release = () => {
      if (closed) return;
      closed = true;
      entry.readers--;
      clearTimeout(timer);
      if (waiting) {
        entry.wake.delete(waiting);
        waiting();
      }
    };
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        timer = setTimeout(() => {
          streamDrops.inc({ outcome: "reader_timeout" });
          release();
          controller.error(interrupted());
        }, this.limits.readerMs);
        timer.unref?.();
      },
      pull: async (controller) => {
        while (!closed && next >= entry.chunks.length && !entry.done)
          await new Promise<void>((r) => entry.wake.add((waiting = r)));
        if (closed) return;
        if (next < entry.chunks.length)
          controller.enqueue(entry.chunks[next++]!);
        else {
          release();
          if (entry.failed) controller.error(interrupted());
          else controller.close();
        }
      },
      cancel: () => {
        if (!closed && (!entry.done || next < entry.chunks.length)) streamDrops.inc({ outcome: "disconnect" });
        release();
      },
    });
    return new Response(body, { headers: entry.headers });
  }

  /** Stops the running turn on `id`, if any. */
  stop(id: string): void {
    this.live.get(id)?.stop.abort();
  }

  private async drain(
    id: string,
    entry: Live,
    body: ReadableStream<Uint8Array>,
  ) {
    const reader = body.getReader();
    try {
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        entry.chunks.push(r.value);
        entry.bytes += r.value.byteLength;
        this.notify(entry);
        if (entry.bytes > this.limits.maxBytes) {
          streamDrops.inc({ outcome: "buffer_limit" });
          entry.failed = true;
          entry.stop.abort();
          break;
        }
      }
    } catch {
      entry.failed = true;
      streamDrops.inc({ outcome: "stream_error" });
      logger.log("error", "chat.stream_failed");
    } finally {
      void reader.cancel().catch(() => undefined);
      entry.done = true;
      this.notify(entry);
      this.live.delete(id);
    }
  }

  private notify(entry: Live) {
    for (const wake of entry.wake) wake();
    entry.wake.clear();
  }
}
