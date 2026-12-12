import { z } from "zod";
import { apiError, body } from "@/lib/api/server";
import { forward } from "@/lib/api/engine";

export async function POST(request: Request, context: { params: Promise<{ action: string[] }> }) {
  const action = (await context.params).action.join("/");
  if (!process.env.FALKON_BETA_PRODUCT || !["register", "sign-in/email", "sign-out"].includes(action))
    return new Response(null, { status: 404 });
  try {
    return await forward("/api/auth/" + action, { method: "POST", body: await body(request, z.record(z.string(), z.string())) });
  } catch (e) { return apiError(e); }
}
