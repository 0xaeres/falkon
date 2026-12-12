import { z } from "zod";
import { apiError, body } from "@/lib/api/server";
import { forward } from "@/lib/api/engine";
import { verdicts } from "@/lib/sessionVerdicts";

export async function POST(request: Request, context: { params: Promise<{ action: string[] }> }) {
  const action = (await context.params).action.join("/");
  if (!process.env.FALKON_BETA_PRODUCT || !["register", "sign-in/email", "sign-out"].includes(action))
    return new Response(null, { status: 404 });
  try {
    const res = await forward("/api/auth/" + action, { method: "POST", body: await body(request, z.record(z.string(), z.string())) });
    // Signed-out cookies must not keep a cached "signed in" verdict; refetching other cookies is cheap. Clear after the
    // engine ends the session: a page request in flight meanwhile would otherwise re-cache "signed in".
    if (action === "sign-out") verdicts.clear();
    return res;
  } catch (e) { return apiError(e); }
}
