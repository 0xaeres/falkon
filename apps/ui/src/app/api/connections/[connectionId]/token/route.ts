import { z } from "zod";
import { apiError, body } from "@/lib/api/server";
import { forward } from "@/lib/api/engine";

type Route = { params: Promise<{ connectionId: string }> };
const segment = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => value !== "." && value !== "..");
const input = z.strictObject({ token: z.string().trim().min(1).max(200) });

const refuse = (status: number, error: string) => Response.json({ error }, { status });

/**
 * Replaces the access token of one connection. The answer is empty on success, and on failure one of the fixed
 * sentences below: a validation or engine message can repeat what was sent, and the engine's record is not needed.
 */
export async function PUT(request: Request, context: Route) {
  const id = segment.safeParse((await context.params).connectionId);
  if (!id.success) return refuse(400, "Invalid connection.");
  let payload: z.infer<typeof input>;
  try {
    payload = await body(request, input);
  } catch (error) {
    // zod names unknown fields in its messages.
    return error instanceof z.ZodError ? refuse(400, "Send one access token of 1 to 200 characters, and nothing else.") : apiError(error);
  }
  const res = await forward(`/connections/${encodeURIComponent(id.data)}/token`, { method: "PUT", body: payload });
  const answer = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (res.ok) return new Response(null, { status: 204 });
  if (res.status === 422) return refuse(422, "The code host rejected this token.");
  if (res.status === 404) return refuse(404, "Connection not found.");
  if (res.status === 502 && answer?.error === "The code host could not be reached.") return refuse(502, "The code host could not be reached.");
  return refuse(res.status, "Falkon could not confirm the change.");
}
