import { z } from "zod";
import { apiError, body } from "@/lib/api/server";
import { forward } from "@/lib/api/engine";
import { verdicts } from "@/lib/sessionVerdicts";

export async function POST(request: Request) {
  if (!process.env.FALKON_BETA_PRODUCT) return new Response(null, { status: 404 });
  try {
    await body(request, z.object({}).strict());
    // The cached verdict still says "not accepted"; drop it so the next page load sees the acknowledgement.
    verdicts.clear();
    return await forward("/ui/beta/notice", { method: "POST", body: {} });
  } catch (e) { return apiError(e); }
}
