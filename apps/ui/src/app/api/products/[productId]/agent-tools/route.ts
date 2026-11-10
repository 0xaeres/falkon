import { proxy, type ProductRoute } from "@/lib/api/server";
import { agentToolsRequestSchema } from "@falkon/contracts";
export async function PATCH(request: Request, context: ProductRoute) {
  const { productId } = await context.params;
  return proxy(
    `/ui/products/${encodeURIComponent(productId)}/agent-tools`,
    "PATCH",
    request,
    agentToolsRequestSchema,
  );
}
