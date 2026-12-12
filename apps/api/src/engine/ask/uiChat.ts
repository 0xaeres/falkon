import { createUIMessageStreamResponse, type UIMessage } from "ai";
import { gitRead, type Scope } from "@falkon/shared";
import { createMessageStream } from "./agent";
import { breaker } from "./breaker";
import { chatName, pickModel } from "./chat";
import { refuseOverDailyCap } from "./usage";
import { buildDiagrams } from "./diagram";
import { buildEvidence } from "./evidence";
import type { LanguageModelInfo } from "./models";

/**
 * One chat turn for the UI (S21), as a Web Response carrying the AI SDK UI message stream. The api package
 * loads this module on the first message request so the `ai` SDK stays out of its idle memory. A missing or
 * unconfigured model throws an AskError before any byte is produced.
 */
export async function uiChatResponse(o: {
  messages: UIMessage[];
  selectedRepos: string[];
  scope: Scope;
  languageModel?: LanguageModelInfo;
  productId: string;
  generation: string;
  /** The first question when the chat has no name yet; it is named from it. */
  nameFrom?: string;
  abortSignal?: AbortSignal;
  /** Runs once the model is picked, before the first byte: where the caller stores the question. */
  onAccepted?: () => Promise<void>;
  onFinish: (messages: UIMessage[], name: string | undefined) => Promise<void>;
}): Promise<Response> {
  const { model, caps } = await pickModel(o.languageModel);
  // Over the Product's daily cap: refused here, before the breaker, the stored question and any model call (D231).
  await refuseOverDailyCap(o.productId, caps.dailyTokens);
  // The breaker refuses here, before onAccepted stores the question; the slot is held until the turn ends.
  const permit = breaker.admit(model);
  try {
    await o.onAccepted?.();
  } catch (e) {
    permit.release();
    throw e;
  }
  // Started now so the stream does not wait for it; a failure only leaves the chat unnamed.
  const name = o.nameFrom === undefined ? undefined : chatName(o.nameFrom, model, o.productId, o.abortSignal).catch(() => undefined);
  const stream = await createMessageStream({
    permit,
    product: o.productId,
    messages: o.messages,
    selectedRepos: o.selectedRepos,
    scope: o.scope,
    model,
    abortSignal: o.abortSignal,
    onFinish: async (messages) => o.onFinish(messages, await name),
    // Evidence and the answer first, then the rendered diagrams (written, and stored, with the same message).
    postProcess: async (ctx) => [
      ...(await buildEvidence({ ...ctx, scopeAllows: o.scope.allows, productId: o.productId, generation: o.generation, readFile: gitRead.readFile })),
      ...(await buildDiagrams(ctx.text)),
    ],
    diagrams: true,
    audience: "human",
  });
  return createUIMessageStreamResponse({ stream });
}
