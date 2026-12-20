import { createUIMessageStream, jsonSchema, NoSuchToolError, streamText, tool, type ModelMessage, type StepResult, type UIMessageChunk, type ToolSet, type UIMessage } from "ai";
import { gitRead, gitToolDefinitions, gitToolNames, historyToolDefinitions, historyToolNames, toolDefinitions, toolJsonSchema, toolNames, type AnyToolDefinition, type Scope, type ToolSource } from "@falkon/shared";
import { firstChunk, recordModelError, toolCalls, toolErrors } from "../../telemetry/chat";
import { toolDeps } from "../tools";
import { familyOn } from "../toolFamily";
import { answerPart } from "./answer";
import { countsAsFailure, type Permit } from "./breaker";
import { aiModel, type LanguageModelConfig } from "./models";
import { isHistoryQuery } from "./recipes";
import { dynamicPrompt, STATIC_PROMPT, type Audience } from "./prompt";
import { cachedOf, recordUsage, spent } from "./usage";

const MAX_STEPS = () => Number(process.env.FALKON_CHAT_MAX_STEP_COUNT ?? 30);
/** A provider that goes silent this long mid-call, or a turn that runs this long, ends as an error that counts against the model. Read per call so tests can shorten them. */
const IDLE_MS = () => Number(process.env.FALKON_MODEL_IDLE_MS ?? 60_000);
const TOTAL_MS = () => Number(process.env.FALKON_MODEL_TOTAL_MS ?? 600_000);
const STALLED = "The model stopped responding. Try again.";
/** An abort or timeout the caller did not ask for: only the SDK's own idle or total deadline raises one while our signal is still clear. */
const deadlineHit = (error: unknown, signal: AbortSignal) => !signal.aborted && error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");

/** The most bytes of one tool result the model sees (D191). Sources sent to the UI are not capped. */
export const MODEL_TOOL_OUTPUT_MAX_BYTES = 16_384;
const NOTICE_RESERVE = 256;
/** Tools that enforce their own, larger cut (get_diff: 30,000 bytes, middle removed, hidden files dropped from sources); the generic cut would remove the tail they keep and leave sources the model never saw. */
const SELF_CUT_TOOLS = new Set(["get_diff"]);

/** The text of a tool result as the model sees it: whole when within the cap, else cut at a line boundary (inside the line, at a character boundary, when one line is longer than the cap) plus a notice. */
export function modelText(output: unknown, tool?: string): string {
  const raw = (output as { output?: unknown } | undefined)?.output;
  const full = typeof raw === "string" ? raw : JSON.stringify(output) ?? "";
  const buf = Buffer.from(full);
  if (buf.length <= MODEL_TOOL_OUTPUT_MAX_BYTES || (tool && SELF_CUT_TOOLS.has(tool))) return full;
  const budget = MODEL_TOOL_OUTPUT_MAX_BYTES - NOTICE_RESERVE;
  let end = buf.subarray(0, budget + 1).lastIndexOf(0x0a);
  if (end <= 0) for (end = budget; end > 0 && (buf[end]! & 0xc0) === 0x80; end--); // inside one long line: back to a character start
  const kept = buf.subarray(0, end).toString();
  const lines = (s: string) => s.split("\n").length;
  return `${kept}\n[output cut: ${buf.length - end} bytes, ${lines(full) - lines(kept)} lines dropped; narrow with path, pattern or repo, or read with offset and limit]`;
}

const STUBBED_TOOLS = new Set(["grep", "glob", "list_tree"]);
const KEEP_STEPS = 3;

/** The model's copy of the conversation with `grep`, `glob` and `list_tree` results older than the last three steps (one tool message each) cut to a stub line (D193); `read_file`, git and history results are never stubbed, an error result is never stubbed, and a stub that would not be smaller leaves the result whole. */
export function stubOldSearchResults(messages: ModelMessage[]): ModelMessage[] {
  const inputs = new Map(messages.flatMap((m) => (m.role === "assistant" && Array.isArray(m.content) ? m.content : [])).flatMap((p) => (p.type === "tool-call" ? [[p.toolCallId, p.input] as const] : [])));
  let old = messages.filter((m) => m.role === "tool").length - KEEP_STEPS;
  return messages.map((m) => {
    if (m.role !== "tool" || old-- <= 0) return m;
    return {
      ...m,
      content: m.content.map((p) => {
        if (p.type !== "tool-result" || !STUBBED_TOOLS.has(p.toolName) || p.output.type === "error-text") return p; // an error hint may be what the model needs
        const o = p.output;
        const text = o.type === "content" ? o.value.map((v) => (v.type === "text" ? v.text : "")).join("") : o.type === "text" ? o.value : undefined;
        if (text === undefined) return p;
        const size = Buffer.byteLength(text);
        const stub = `[${p.toolName} ${JSON.stringify(inputs.get(p.toolCallId))}: ${size} bytes; rerun to see]`;
        if (Buffer.byteLength(stub) >= size) return p;
        return { ...p, output: { type: "text" as const, value: stub } };
      }),
    };
  });
}

/** The first ten tools, in the order the model has always seen them; every other registered tool follows in registry order. */
const CORE_TOOL_ORDER = ["read_file", "list_branches", "list_commits", "list_repos", "get_diff", "grep", "glob", "find_symbol_references", "find_symbol_definitions", "list_tree"] as const;

/** MCP tools the chat agent is never offered: the agent tier (they would nest a model run in a model run). They are added by `mcp.ts` itself, not in the three registries, so nothing here filters them; the parity test reads this list. */
export const CHAT_EXCLUDED_TOOLS = ["ask_codebase", "research_codebase", "list_language_models"] as const;

/** Every registered tool the chat offers, in order: the core ten, then shared, pull request (MCP_HISTORY_TOOLS) and git (MCP_GIT_TOOLS) tools. */
export function chatToolDefinitions(): [string, AnyToolDefinition][] {
  const all = [
    ...toolNames.map((n) => [n, toolDefinitions[n]]),
    ...(familyOn("MCP_HISTORY_TOOLS") ? historyToolNames.map((n) => [n, historyToolDefinitions[n]]) : []),
    ...(familyOn("MCP_GIT_TOOLS") ? gitToolNames.map((n) => [n, gitToolDefinitions[n]]) : []),
  ] as [string, AnyToolDefinition][];
  const core = CORE_TOOL_ORDER.flatMap((n) => all.filter(([name]) => name === n));
  return [...core, ...all.filter(([n]) => !(CORE_TOOL_ORDER as readonly string[]).includes(n))];
}

const HISTORY_FAMILY: readonly string[] = [...historyToolNames, ...gitToolNames];

/** The agent's tools: the shared definitions, scoped to the caller and the chat's selected repos. `history: false` drops the pull request and git tools (D194). */
export function agentTools(scope: Scope, selectedRepos: string[], onSource: (s: ToolSource) => void, history = true) {
  return Object.fromEntries(
    chatToolDefinitions().filter(([n]) => history || !HISTORY_FAMILY.includes(n)).map(([name, d]) => {
      return [
        name,
        tool({
          description: d.description,
          // zod emits draft-2020-12 JSON Schema, wider than the JSONSchema7 type that @types/json-schema gives `ai` when it is installed.
          inputSchema: jsonSchema(toolJsonSchema(d.inputSchema) as Parameters<typeof jsonSchema>[0], {
            validate: (value) => {
              const parsed = d.inputSchema.safeParse(value);
              return parsed.success ? { success: true, value: parsed.data } : { success: false, error: parsed.error };
            },
          }),
          needsApproval: !d.isReadOnly,
          execute: async (args) => {
            toolCalls.inc();
            try {
              const r = await d.execute(args, { deps: toolDeps, scope, selectedRepos });
              r.sources?.forEach(onSource);
              return r;
            } catch (error) {
              toolErrors.inc();
              throw error;
            }
          },
          // The model sees only the text; sources go to the UI as data parts.
          toModelOutput: ({ output }) => ({ type: "content", value: [{ type: "text", text: modelText(output, name) }] }),
        }),
      ];
    }),
  );
}

const CACHE_MARK = { providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } } as const;

/** The messages with cache markers (Anthropic, D232) on the newest one and on the last stable one: the tool message KEEP_STEPS before the last three, whose stubbed form is final, so the next step reads everything up to it. */
function markCacheable(messages: ModelMessage[]): ModelMessage[] {
  const tools = messages.flatMap((m, i) => (m.role === "tool" ? [i] : []));
  const marked = new Set([messages.length - 1, tools[tools.length - 1 - KEEP_STEPS]]);
  return messages.map((m, i) => (marked.has(i) ? { ...m, ...CACHE_MARK } : m));
}

/** One step's cost: tokens (0 when the provider reports none) and the UTF-8 bytes of each tool result text the model sees next. */
export interface StepRecord { in: number; cached: number; out: number; toolBytes: { tool: string; bytes: number }[] }

export function stepRecord(step: StepResult<ToolSet>): StepRecord {
  const u = step.usage;
  const toolBytes = step.content.flatMap((c) => {
    if (c.type === "tool-error") return [{ tool: c.toolName, bytes: Buffer.byteLength(c.error instanceof Error ? c.error.message : String(c.error)) }];
    if (c.type !== "tool-result") return [];
    return [{ tool: c.toolName, bytes: Buffer.byteLength(modelText(c.output, c.toolName)) }];
  });
  return { in: u.inputTokens ?? 0, cached: cachedOf(u), out: u.outputTokens ?? 0, toolBytes };
}

/** Model input for a conversation: user text, and only the answer part of earlier assistant turns. */
function modelMessages(messages: UIMessage[]): ModelMessage[] {
  return messages.flatMap((m): ModelMessage[] => {
    if (m.role === "user") return [{ role: "user", content: m.parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("") }];
    if (m.role === "assistant") {
      const a = answerPart(m, false);
      return a ? [{ role: "assistant", content: [{ type: "text", text: a.text }] }] : [];
    }
    return [];
  });
}

/** Files the user mentioned (file data-source parts on the last message) in repos the caller may see, with their source text. */
async function mentionedFiles(messages: UIMessage[], scope: Scope) {
  const last = messages.at(-1);
  const files = (last?.parts ?? []).filter((p) => p.type === "data-source").map((p) => (p as { data: ToolSource }).data).filter((s) => s.type === "file" && scope.allows(s.repo));
  const out = [];
  for (const f of files) {
    try {
      out.push({ path: f.path, repo: f.repo, language: "", revision: f.revision, source: await gitRead.readFile(f.repo, f.path, f.revision) });
    } catch {
      /* unreadable: left out */
    }
  }
  return out;
}

/**
 * One chat turn: one streamText run over the shared tools, at most FALKON_CHAT_MAX_STEP_COUNT
 * steps, as an AI SDK UI message stream (text, reasoning, tool calls, data-source parts, metadata).
 */
export async function createMessageStream(o: Turn) {
  try {
    return await streamFor(o, o.permit);
  } catch (e) {
    o.permit.release();
    throw e;
  }
}

interface Turn {
  messages: UIMessage[];
  selectedRepos: string[];
  scope: Scope;
  model: LanguageModelConfig;
  onFinish?: (messages: UIMessage[]) => Promise<void> | void;
  /** Stops the model run (an explicit Stop). */
  abortSignal?: AbortSignal;
  /** The UI chat renders ```archify blocks: adds the diagram guidance to the prompt. The MCP and blocking paths leave it off. */
  diagrams?: boolean;
  /** The slot the caller took with `breaker.admit` before it stored anything (R2). Released on every way the turn ends. */
  permit: Permit;
  /** Who reads the answer: the UI chat is a person, ask_codebase over MCP is another agent. Set at every call site. */
  audience: Audience;
  /** The Product whose daily usage this run is added to (D231); none, nothing is metered. */
  product?: string;
  /** Per-call caps (MCP ask_codebase): the run stops once its calls have spent `callTokens` (checked between steps) or has run `callSeconds`, and says why through `onStop`. */
  limits?: { callTokens: number; callSeconds: number; onStop: (why: "tokens" | "seconds") => void };
  /** Extra data parts written (and persisted) once the model stream has ended, before the finish chunk. */
  postProcess?: (ctx: { text: string; sources: ToolSource[]; stepCapHit: boolean; toolCalls: number }) => Promise<{ type: `data-${string}`; data: unknown }[]>;
}

async function streamFor(o: Turn, permit: Permit) {
  const startedAt = performance.now();
  const { model, temperature } = await aiModel(o.model).catch((error: unknown) => {
    recordModelError(o.model, "error");
    throw error;
  });
  const repos = [...o.selectedRepos].sort((a, b) => a.localeCompare(b));
  const query = o.messages.findLast((m) => m.role === "user")?.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ");
  // History tools and recipes go with the whole conversation's user text (not only the last message), so a follow-up in a history chat keeps them.
  const history = isHistoryQuery(o.messages.filter((m) => m.role === "user").flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : ""))).join("\n"));
  const dyn = dynamicPrompt({ repos, files: await mentionedFiles(o.messages, o.scope), query, diagrams: o.diagrams, audience: o.audience, history });
  // A reader that cancels the stream stops the model run, so the slot frees.
  const stop = new AbortController();
  const signal = o.abortSignal ? AbortSignal.any([o.abortSignal, stop.signal]) : stop.signal;
  const stream = createUIMessageStream({
    onError: (e) => (deadlineHit(e, signal) ? STALLED : e instanceof Error ? e.message : String(e)),
    originalMessages: o.messages,
    onFinish: async ({ messages }) => o.onFinish?.(messages),
    execute: async ({ writer }) => {
      const reported: Parameters<typeof spent>[0] = [];
      const timer = o.limits && setTimeout(() => (o.limits!.onStop("seconds"), stop.abort()), o.limits.callSeconds * 1000);
      try {
        writer.write({ type: "start" });
        const started = Date.now();
        const sources: ToolSource[] = [];
        const steps: StepRecord[] = [];
        let errored = false;
        let seenChunk = false;
        // Anthropic caches only what is marked (D232); OpenAI-style providers cache by themselves and get no marker.
        const cached = o.model.provider === "anthropic";
        const result = streamText({
          model,
          system: [{ role: "system", content: STATIC_PROMPT, ...(cached ? CACHE_MARK : {}) }, ...(dyn ? [{ role: "system" as const, content: dyn }] : [])],
          messages: modelMessages(o.messages),
          tools: agentTools(o.scope, repos, (data) => (sources.push(data), writer.write({ type: "data-source", data })), history),
          temperature,
          abortSignal: signal,
          timeout: { chunkMs: IDLE_MS(), totalMs: TOTAL_MS() },
          stopWhen: [
            ({ steps }) => steps.length >= MAX_STEPS(),
            // Usage is known per step, so the token cap is checked between steps; a run that was already answering ends on its own and is not "stopped".
            ({ steps }) => !!o.limits && steps.reduce((n, s) => n + (s.usage.inputTokens ?? 0) + (s.usage.outputTokens ?? 0), 0) >= o.limits.callTokens && (o.limits.onStop("tokens"), true),
          ],
          toolChoice: "auto",
          // The last allowed step may not call a tool, so a capped run still ends with an answer (D192); old search results shrink to stubs in the model's copy (D193).
          prepareStep: ({ stepNumber, messages }) => ({ messages: cached ? markCacheable(stubOldSearchResults(messages)) : stubOldSearchResults(messages), ...(stepNumber === MAX_STEPS() - 1 ? { toolChoice: "none" as const } : {}) }),
          // A model that capitalises a tool name gets the lowercase tool.
          experimental_repairToolCall: async ({ toolCall, tools, error }) => {
            if (NoSuchToolError.isInstance(error)) {
              const lower = toolCall.toolName.toLowerCase();
              if (lower !== toolCall.toolName && lower in tools) return { ...toolCall, toolName: lower };
            }
            return null;
          },
          onChunk: () => {
            if (seenChunk) return;
            seenChunk = true;
            firstChunk.observe({}, (performance.now() - startedAt) / 1000);
          },
          onStepFinish: (step) => {
            const r = stepRecord(step);
            steps.push(r);
            reported.push(step.usage);
            console.log(`[ask] step ${steps.length} in=${r.in} cached=${r.cached} out=${r.out} tools=${r.toolBytes.map((t) => `${t.tool}:${t.bytes}`).join(",")}`);
          },
          // The SDK's own idle or total deadline aborts the run (not an error event); our signal is clear then, so it is the model's failure.
          onAbort: () => {
            if (signal.aborted) return;
            if (!errored) recordModelError(o.model, "timeout");
            errored = true;
            permit.failure();
          },
          onError: ({ error }) => {
            if (!signal.aborted && !errored) {
              const outcome = deadlineHit(error, signal) ? "timeout" : countsAsFailure(error) ? "provider_error" : "error";
              recordModelError(o.model, outcome);
            }
            errored = true;
            // A user Stop is neither; a client error (bad key, bad request) is not the model's failure.
            if (!signal.aborted && countsAsFailure(error)) permit.failure();
            else permit.release();
          },
        });
        await new Promise<void>((resolve) =>
          writer.merge(result.toUIMessageStream({ originalMessages: o.messages, sendReasoning: true, sendStart: false, sendFinish: false, onFinish: () => resolve() })),
        );
        clearTimeout(timer);
        // The model run is over: a clean end is a success (it frees the slot); a Stop or an error was settled already.
        if (!errored && !signal.aborted) permit.success();
        if (o.postProcess) {
          // A failed model run already put an error chunk in the stream: it gets no answer parts.
          const done = await Promise.all([result.text, result.steps]).catch(() => undefined);
          if (done) for (const part of await o.postProcess({ text: done[0], sources, stepCapHit: done[1].length >= MAX_STEPS(), toolCalls: done[1].reduce((n, s) => n + s.toolCalls.length, 0) })) writer.write(part);
        }
        const usage = await result.totalUsage;
        writer.write({
          type: "message-metadata",
          messageMetadata: {
            totalTokens: usage.totalTokens ?? 0,
            totalInputTokens: usage.inputTokens ?? 0,
            totalOutputTokens: usage.outputTokens ?? 0,
            totalResponseTimeMs: Date.now() - started,
            modelName: o.model.displayName ?? o.model.model,
            steps,
            totalCachedInputTokens: steps.reduce((n, s) => n + s.cached, 0),
          },
        });
        writer.write({ type: "finish" });
      } finally {
        clearTimeout(timer);
        permit.release();
        // Whatever ended the run (answer, error, Stop, a cap, the client leaving): the steps that finished were paid for.
        await recordUsage(o.product, spent(reported, "ask run"));
      }
    },
  });
  const reader = stream.getReader();
  return new ReadableStream<UIMessageChunk>({
    pull: async (c) => {
      const r = await reader.read();
      if (r.done) c.close();
      else c.enqueue(r.value);
    },
    cancel: (reason) => (stop.abort(), reader.cancel(reason)),
  });
}
