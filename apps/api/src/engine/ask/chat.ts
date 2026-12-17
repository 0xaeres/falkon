import { randomUUID } from "node:crypto";
import { generateText, type UIMessage } from "ai";
import { prisma, type ChatVisibility } from "@falkon/db";
import { gitRead, type Scope } from "@falkon/shared";
import { configureChatMetrics, recordModelError } from "../../telemetry/chat";
import { AskError } from "./errors";
import { answerPart, sourcesOf, toPortableMarkdown } from "./answer";
import { createMessageStream } from "./agent";
import { breaker, countsAsFailure } from "./breaker";
import { aiModel, describeModel, modelKey, modelsAndCaps, toInfo, type AgentCaps, type LanguageModelConfig, type LanguageModelInfo } from "./models";
import { CHAT_NAME_PROMPT } from "./prompt";
import { productDeps } from "../tools";
import { recordUsage, refuseOverDailyCap, spent } from "./usage";

/** The Falkon UI's thread page (FALKON_UI_URL, trailing slash trimmed; unset or empty uses the local default). */
export const threadUrl = (product: string, id: string) => `${(process.env.FALKON_UI_URL || "http://127.0.0.1:3100").replace(/\/$/, "")}/${encodeURIComponent(product)}/chat/${encodeURIComponent(id)}`;

/** The new chat row: PUBLIC for anonymous callers, else the requested visibility (PRIVATE by default); `productId` makes it a thread of that Product. */
export function newChatData(scope: Scope, requested: ChatVisibility | undefined, productId: string | undefined) {
  const authenticated = scope.principal !== undefined && scope.principal !== "anonymous";
  const visibility: ChatVisibility = requested && authenticated ? requested : authenticated ? "PRIVATE" : "PUBLIC";
  return { visibility, createdBy: scope.principal, productId, messages: [] };
}

// Lives in errors.ts so http.ts (reached from the MCP path) need not load this module and the `ai` SDK.
export { AskError };

/** The configured model to use (the requested one, else the first) and the usage caps, from one config load. */
export async function pickModel(requested?: LanguageModelInfo): Promise<{ model: LanguageModelConfig; caps: AgentCaps }> {
  const { models, caps } = await modelsAndCaps();
  if (models.length === 0) throw new AskError(400, "INVALID_REQUEST_BODY", "No language models are configured. Please configure at least one language model.");
  configureChatMetrics(models, breaker.allowsNaming);
  if (!requested) return { model: models[0]!, caps };
  const model = models.find((x) => modelKey(toInfo(x)) === modelKey(requested));
  if (!model) throw new AskError(400, "INVALID_REQUEST_BODY", `Language model '${requested.provider}/${requested.model}' is not configured.`);
  return { model, caps };
}

/** Repo names, checked to exist and to be visible to the caller. */
export async function resolveRepos(names: string[], scope: Scope) {
  for (const n of names) {
    const r = scope.allows(n) ? await prisma.repo.findUnique({ where: { name: n }, select: { id: true } }) : null;
    if (!r) throw new AskError(400, "INVALID_REQUEST_BODY", `Repository '${n}' not found.`);
  }
  return names;
}

/** Naming's own concurrency cap per model, apart from the answers' slots: a saturated model skips naming rather than queue it. */
export const MAX_NAMING = 8;
const NAME_MS = () => Number(process.env.FALKON_NAME_TIMEOUT_MS ?? 15_000);
const naming = new Map<string, number>();

/** The chat's name from its first question; undefined (the chat keeps its fallback name) while the model's breaker is open, its naming slots are taken, or `stop` (the turn's Stop) fires. Bounded by NAME_MS. Its usage counts toward `product`'s day (D231). */
export async function chatName(question: string, m: LanguageModelConfig, product?: string, stop?: AbortSignal) {
  const id = `${m.provider}/${m.model}`;
  if (stop?.aborted || !breaker.allowsNaming(m) || (naming.get(id) ?? 0) >= MAX_NAMING) return undefined;
  naming.set(id, (naming.get(id) ?? 0) + 1);
  try {
    const { model } = await aiModel(m);
    const abortSignal = AbortSignal.any([AbortSignal.timeout(NAME_MS()), ...(stop ? [stop] : [])]);
    const { text, usage } = await generateText({ model, prompt: CHAT_NAME_PROMPT(question), abortSignal });
    breaker.noted(m, true);
    await recordUsage(product, spent([usage], "chat name"));
    return text;
  } catch (e) {
    if (stop?.aborted) return undefined;
    const timeout = e instanceof Error && e.name === "TimeoutError";
    const providerError = countsAsFailure(e);
    recordModelError(m, timeout ? "timeout" : providerError ? "provider_error" : "error");
    if (providerError) breaker.noted(m, false);
    throw e;
  } finally {
    naming.set(id, (naming.get(id) ?? 1) - 1);
  }
}

/**
 * Drains a UI message stream: the work happens in its onFinish. An error chunk (a provider or
 * agent failure) fails the ask as a 500 UNEXPECTED_ERROR rather than a partial answer.
 */
export async function drain(s: ReadableStream<{ type: string; errorText?: string }>) {
  const r = s.getReader();
  let error: string | undefined;
  for (let c = await r.read(); !c.done; c = await r.read()) if (c.value.type === "error") error ??= c.value.errorText ?? "Unknown error";
  if (error !== undefined) throw new AskError(500, "UNEXPECTED_ERROR", error);
}

/** The UI chat's evidence step for a Product: the same `buildEvidence` over the Product's current generation (none yet: an empty id, as `messagesToAnswers` reads a missing one). */
async function evidenceFor(product: string, scope: Scope) {
  const { buildEvidence } = await import("./evidence");
  const generation = await productDeps.generation(product);
  return (ctx: Parameters<NonNullable<Parameters<typeof createMessageStream>[0]["postProcess"]>>[0]) =>
    buildEvidence({ ...ctx, scopeAllows: scope.allows, productId: product, generation, readFile: gitRead.readFile });
}

/**
 * The blocking Ask (/api/chat/blocking and MCP ask_codebase): creates a chat, runs one
 * agent turn to completion, names the chat, and returns the answer as portable markdown.
 */
export async function askCodebase(o: { query: string; repos?: string[]; languageModel?: LanguageModelInfo; visibility?: ChatVisibility; scope: Scope; product?: string }) {
  const { model, caps } = await pickModel(o.languageModel);
  // Before any model call and before the chat row is created: a refused ask leaves nothing behind.
  await refuseOverDailyCap(o.product, caps.dailyTokens);
  const permit = breaker.admit(model);
  let stopped: "tokens" | "seconds" | undefined;
  let repos: string[], chat: { id: string }, user: UIMessage, postProcess: Awaited<ReturnType<typeof evidenceFor>> | undefined, stream: Awaited<ReturnType<typeof createMessageStream>>;
  let final: UIMessage[] = [];
  try {
    repos = await resolveRepos(o.repos ?? [], o.scope);
    chat = await prisma.chat.create({ data: newChatData(o.scope, o.visibility, o.product) });
    user = { id: randomUUID(), role: "user", parts: [{ type: "text", text: o.query }] };
    // A thread of a Product stores what the UI chat stores (answer and evidence parts), so its page renders the answer.
    postProcess = o.product ? await evidenceFor(o.product, o.scope) : undefined;
    stream = await createMessageStream({ messages: [user], selectedRepos: repos, scope: o.scope, model, permit, onFinish: (m) => void (final = m), postProcess, audience: "agent", product: o.product, limits: { callTokens: caps.callTokens, callSeconds: caps.callSeconds, onStop: (why) => void (stopped = why) } });
  } catch (e) {
    permit.release();
    throw e;
  }
  const [, name] = await Promise.all([drain(stream), chatName(o.query, model, o.product)]);
  // The chat may have been deleted while the agent ran: the answer still returns, without a link.
  const saved = await prisma.chat.update({ where: { id: chat.id }, data: { messages: final as object[], name } }).then(() => true, (e: { code?: string }) => {
    if (e?.code !== "P2025") throw e;
    return false;
  });
  const assistant = final.find((m) => m.role === "assistant");
  const text = assistant ? (answerPart(assistant, false)?.text ?? "") : "";
  return {
    answer: toPortableMarkdown(text, sourcesOf(final)),
    chatId: chat.id,
    chatUrl: saved && o.product ? threadUrl(o.product, chat.id) : undefined,
    languageModel: await describeModel(model),
    stopNote: stopped && (stopped === "tokens" ? `Stopped early: this call reached its limit of ${caps.callTokens.toLocaleString("en-US")} tokens.` : `Stopped early: this call reached its limit of ${caps.callSeconds} seconds.`) + " The answer above is only what the agent had by then.",
  };
}
