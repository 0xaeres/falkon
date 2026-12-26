import { z } from "zod";
import {
  answerSchema,
  branchListSchema,
  connectionSchema,
  productSchema,
  repositorySchema,
  searchResponseSchema,
  statusSchema,
  threadSchema,
  threadSummarySchema,
  type AgentToolsRequest,
  type EditRequest,
  type KnowledgeActionRequest,
  type SetupRequest,
} from "@falkon/contracts";

// Set this to a compatible gateway when real endpoints replace the local mock handlers.
const base = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api";
export const keys = {
  products: `${base}/products`,
  repositories: (connectionId: string, q = "") =>
    `${base}/repositories?connection=${encodeURIComponent(connectionId)}&q=${encodeURIComponent(q)}`,
  /** One repository's branches on the code host; only requested when its dropdown opens. */
  branches: (connectionId: string, org: string, name: string) =>
    `${base}/connections/${encodeURIComponent(connectionId)}/repositories/${encodeURIComponent(org)}/${encodeURIComponent(name)}/branches`,
  product: (id: string) => `${base}/products/${encodeURIComponent(id)}`,
  status: (id: string) => `${base}/products/${encodeURIComponent(id)}/status`,
  token: (connectionId: string) =>
    `${base}/connections/${encodeURIComponent(connectionId)}/token`,
  events: (id: string) => `${base}/products/${encodeURIComponent(id)}/events`,
  threads: (id: string) => `${base}/products/${encodeURIComponent(id)}/threads`,
  thread: (productId: string, threadId: string) =>
    `${base}/products/${encodeURIComponent(productId)}/threads/${encodeURIComponent(threadId)}`,
  search: (id: string, params: URLSearchParams) =>
    `${base}/products/${encodeURIComponent(id)}/search?${params}`,
  messages: (productId: string, threadId: string) =>
    `${keys.thread(productId, threadId)}/messages`,
  stream: (productId: string, threadId: string) =>
    `${keys.thread(productId, threadId)}/stream`,
  stop: (productId: string, threadId: string) =>
    `${keys.thread(productId, threadId)}/stop`,
};
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    /** Set when the api named the refusal: `MODEL_UNAVAILABLE`. */
    public code?: string,
  ) {
    super(message);
  }
}
export async function check(response: Response): Promise<Response> {
  if (!response.ok) {
    const value: unknown = await response.json().catch(() => null);
    const parsed = z.object({ error: z.string() }).safeParse(value);
    // The api's refusal while the model is down carries its seconds in `message`.
    const down = z
      .object({
        errorCode: z.literal("MODEL_UNAVAILABLE"),
        message: z.string(),
      })
      .safeParse(value);
    throw new ApiError(
      parsed.success
        ? parsed.data.error
        : down.success
          ? down.data.message
          : "Falkon is unavailable. Try again.",
      response.status,
      down.success ? down.data.errorCode : undefined,
    );
  }
  return response;
}
async function request<T>(
  url: string,
  schema: z.ZodType<T>,
  method = "GET",
  payload?: unknown,
  redirect?: RequestRedirect,
): Promise<T> {
  const response = await check(
    await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      signal: AbortSignal.timeout(15000),
      redirect,
    }),
  );
  try {
    return schema.parse(await response.json());
  } catch (cause) {
    // The schema's own message is a list of fields: for `cause`, not for the page.
    throw new Error("Falkon sent an answer this page can’t read. Reload the page. If it keeps happening, tell whoever runs Falkon: its web app and engine may be different versions.", { cause });
  }
}
export const api = {
  products: (url = keys.products) => request(url, z.array(productSchema)),
  product: (url: string) => request(url, productSchema),
  // The engine returns 100 matches per page (at most 3); the mock returns one short page.
  async repositories(url: string) {
    const all: z.infer<typeof repositorySchema>[] = [];
    for (let page = 1; page <= 3; page++) {
      const rows = await request(
        `${url}&page=${page}`,
        z.array(repositorySchema),
      );
      all.push(...rows);
      if (rows.length < 100) break;
    }
    return all;
  },
  branches: (url: string) => request(url, branchListSchema),
  status: (url: string) => request(url, statusSchema),
  search: (url: string) => request(url, searchResponseSchema),
  threads: (url: string) => request(url, z.array(threadSummarySchema)),
  thread: (url: string) => request(url, threadSchema),
  // The body carries a token: a redirect must not take it anywhere else.
  connect: (input: unknown) =>
    request(`${base}/connections`, connectionSchema, "POST", input, "error"),
  setup: (input: SetupRequest) =>
    request(keys.products, productSchema, "POST", input),
  edit: (id: string, input: EditRequest) =>
    request(keys.product(id), productSchema, "PATCH", input),
  /** Removes a Product and its chats. */
  deleteProduct: async (id: string) =>
    void (await check(
      await fetch(keys.product(id), {
        method: "DELETE",
        signal: AbortSignal.timeout(15000),
      }),
    )),
  /** Replaces one connection's access token. Saved means 204 and nothing else: a sign-in page answering 200 is not. */
  replaceToken: async (connectionId: string, token: string) => {
    const response = await check(
      await fetch(keys.token(connectionId), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
        signal: AbortSignal.timeout(15000),
        redirect: "error",
      }),
    );
    if (response.status !== 204) throw new ApiError("Falkon could not confirm the change.", response.status);
  },
  sync: (id: string, input: unknown) =>
    request(`${keys.product(id)}/sync`, statusSchema, "POST", input),
  knowledge: (id: string, input: KnowledgeActionRequest) =>
    request(`${keys.product(id)}/knowledge`, statusSchema, "POST", input),
  /** Sets or clears the Product's agent tools override (D230); answers the status. */
  agentTools: (id: string, input: AgentToolsRequest) =>
    request(`${keys.product(id)}/agent-tools`, statusSchema, "PATCH", input),
  newThread: (id: string) => request(keys.threads(id), threadSchema, "POST"),
  /** Ends the answer being written; the engine keeps the question. */
  stopThread: async (productId: string, threadId: string) =>
    void (await check(
      await fetch(keys.stop(productId, threadId), {
        method: "POST",
        signal: AbortSignal.timeout(15000),
      }),
    )),
  /** The user's delete: removes the thread even with answers and stops a turn still being written. */
  removeThread: async (productId: string, threadId: string) =>
    void (await check(
      await fetch(`${keys.thread(productId, threadId)}?force=true`, {
        method: "DELETE",
        signal: AbortSignal.timeout(15000),
      }),
    )),
  /** Best effort: the engine refuses a thread that has answers. */
  deleteThread: async (productId: string, threadId: string) =>
    void (await check(
      await fetch(keys.thread(productId, threadId), {
        method: "DELETE",
        signal: AbortSignal.timeout(15000),
      }),
    )),
};
export { answerSchema };
