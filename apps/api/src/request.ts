import { HttpException } from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import { z } from "zod";

export const MAX_BODY_BYTES = 64 * 1024;

export const error = (statusCode: number, errorCode: string, message: string) => new HttpException({ statusCode, errorCode, message }, statusCode);

/** The raw body, or a 413 as soon as the declared or received size passes `maxBytes`. */
export async function readBody(req: IncomingMessage, maxBytes: number) {
  const tooLarge = () => error(413, "PAYLOAD_TOO_LARGE", `Body exceeds ${maxBytes} bytes.`);
  if (Number(req.headers["content-length"] ?? 0) > maxBytes) throw tooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) break;
    chunks.push(chunk);
  }
  if (size > maxBytes) {
    // Read and drop the rest: left unread, it blocks the next request on a keep-alive connection.
    req.resume();
    throw tooLarge();
  }
  return Buffer.concat(chunks);
}

/** JSON only, at most MAX_BODY_BYTES, validated by `schema`. */
export async function body<T>(req: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  if (!/^application\/json\s*(;|$)/i.test(req.headers["content-type"] ?? "")) throw error(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json.");
  const raw = await readBody(req, MAX_BODY_BYTES);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch {
    throw error(400, "INVALID_REQUEST_BODY", "Body is not valid JSON.");
  }
  const r = schema.safeParse(parsed);
  if (!r.success) throw error(400, "INVALID_REQUEST_BODY", z.prettifyError(r.error));
  return r.data;
}

