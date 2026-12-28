import { isToolUIPart, type UIMessage } from "ai";
import {
  ABSTENTION_INCOMPLETE,
  messagesToAnswers,
  rewriteFileRefs,
  type Answer,
} from "@falkon/contracts";
import { ApiError, api } from "@/lib/api/client";

const ANSWER_TAG = "<!--answer-->";
export const hasAnswer = (message?: UIMessage) =>
  !!message?.parts.some((part) => part.type === "data-answer");
/** The messages that hold finished answers: while one is still streaming, its turn is left out. */
export const settledMessages = (messages: UIMessage[], streaming: boolean) =>
  streaming
    ? messages.slice(
        0,
        messages.at(-1)?.role === "assistant" &&
          messages.at(-2)?.role === "user"
          ? -2
          : -1,
      )
    : messages;
/** A stream picked up on page load comes without its question: a turn for it, or it is joined to the answer before it. */
export const withAsked = (messages: UIMessage[]): UIMessage[] =>
  messages.at(-1)?.role === "user"
    ? messages
    : [...messages, { id: `resumed-${messages.length}`, role: "user", parts: [{ type: "text", text: "" }] }];
/**
 * The stored thread replaces the first `mark` messages, the ones it was read for. What was sent while it loaded stays; if
 * it does not hold that much yet, nothing is replaced.
 */
export const mergeReload = (live: UIMessage[], stored: UIMessage[], mark: number): UIMessage[] => {
  if (stored.length < mark) return live;
  return live.length > mark ? [...stored.slice(0, mark), ...live.slice(mark)] : stored;
};
/** `messagesToAnswers` that returns the same list while it is given the same message objects: every chunk makes a new array, not new finished messages. */
export const stableAnswers = (compute = messagesToAnswers) => {
  let seen: { id: string; messages: UIMessage[]; answers: Answer[] } | undefined;
  return (id: string, messages: UIMessage[]) => {
    if (
      seen?.id !== id ||
      seen.messages.length !== messages.length ||
      messages.some((message, i) => message !== seen!.messages[i])
    )
      seen = { id, messages, answers: compute(id, messages) };
    return seen.answers;
  };
};
/** The streaming preview: the text after the answer tag, references as [n], a half-written reference hidden. */
export const preview = (message?: UIMessage) => {
  const text =
    message?.role === "assistant"
      ? message.parts.findLast((part) => part.type === "text")
      : undefined;
  const raw = text?.type === "text" ? text.text : "";
  const tag = raw.indexOf(ANSWER_TAG);
  return rewriteFileRefs(
    (tag === -1 ? raw : raw.slice(tag + ANSWER_TAG.length)).replace(
      /@file:\{[^}]*$/,
      "",
    ),
  ).trimStart();
};
/** A first message that failed leaves a thread nobody can use: discard it unless this session did not create it or the server already took the question (an assistant message exists). */
export const discardable = (createdHere: boolean, messages: UIMessage[]) =>
  createdHere && !messages.some((message) => message.role === "assistant");
/** The composer text after an error: the typed text stays; else the sent text returns when this send was refused (model unavailable) and no watchdog owns the turn. */
export const restoreText = (
  error: unknown,
  watchActive: boolean,
  current: string,
  sent: string,
) =>
  current ||
  (error instanceof ApiError &&
  error.code === "MODEL_UNAVAILABLE" &&
  !watchActive
    ? sent
    : current);
/** The engine turned the question away before storing it. A 500, 502 or 504 does not prove that: it may have arrived. */
export const refused = (error: unknown) =>
  error instanceof ApiError && (error.status < 500 || error.status === 503);
const WIDE = "(min-width: 1280px)";
export const isWide = () => window.matchMedia(WIDE).matches;
export const subscribeWide = (listener: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
};
/** The engine's display cap: every claim is still in the prose, only the source chips past the cap are not shown. A note, not a warning. */
export const isCapNote = (reason: string) =>
  /not shown \(limit \d+\)/.test(reason);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** One line on how an answer was checked. Counts what it cites, never what it might have looked at. */
export const checkedLine = ({ kind, evidence, abstention }: Answer) => {
  if (kind === "reply") return "";
  if (abstention === ABSTENTION_INCOMPLETE) return "Falkon stopped before it was done";
  if (kind === "abstention") return "Searched your code. Not enough proof to answer";
  const against = `against ${count(evidence.length, "source", "sources")} in ${count(new Set(evidence.map((source) => source.repository)).size, "repository", "repositories")}`;
  return kind === "partial" ? `Partly checked, ${against}` : `Checked ${against}`;
};
/** The engine's fixed reasons in plain words; anything else is shown as it was sent. */
const inPlainWords = (reason: string) => {
  const unchecked = /^(\d+) references? could not be verified\.$/.exec(reason);
  if (unchecked)
    return unchecked[1] === "1"
      ? "One place this answer points to couldn’t be checked against your code, so read that part with care."
      : `${unchecked[1]} places this answer points to couldn’t be checked against your code, so read those parts with care.`;
  if (reason.startsWith("The agent stopped at its step limit"))
    return "Falkon reached the limit on how much it reads for one question, so something may be missing. A narrower question usually gets further.";
  return reason;
};
/** What an answer could not cover: its gaps and the reasons it is partial. */
export const unseen = (answer: Answer) => [
  ...answer.gaps.map((gap) => gap.replace(/^\d+ unresolved targets?\.\s+/, "")),
  ...answer.partialReasons.filter((reason) => !isCapNote(reason)).map(inPlainWords),
];
/** The source to open first: the first one the text cites, else the first one found. */
export const firstCited = (answer: Answer) =>
  answer.paragraphs.flatMap((paragraph) => {
    const inline = /\[(\d+)\]/.exec(paragraph.text)?.[1];
    return inline ? [Number(inline)] : paragraph.citations;
  })[0] ?? answer.evidence[0]?.id;
/** Different files the answer being written has read so far. */
export const filesRead = (message?: UIMessage) =>
  message?.role === "assistant"
    ? new Set(message.parts.flatMap((part) => (part.type === "data-source" ? [JSON.stringify(part.data)] : []))).size
    : 0;
/** The answer being written has used a tool: until then nothing was searched, and a plain reply never does. */
export const searched = (message?: UIMessage) =>
  message?.role === "assistant" &&
  message.parts.some((part) => part.type === "data-source" || isToolUIPart(part));
/** What a screen reader hears, once, when an answer lands. */
export const announcement = (answer: Answer) =>
  [checkedLine(answer) || "Falkon replied", (answer.abstention ?? answer.paragraphs[0]?.text ?? "").replace(/ ?\[\d+\]/g, "")].join(". ");
export const answerText = (answer: Answer) =>
  answer.abstention ??
  answer.paragraphs
    .map(
      (paragraph) =>
        paragraph.text +
        paragraph.citations
          .filter((id) => !paragraph.text.includes(`[${id}]`))
          .map((id) => ` [${id}]`)
          .join(""),
    )
    .join("\n\n");
/** Asks the server to end the answer, once more if the first call fails; false when it could not. */
export const stopOnServer = async (productId: string, threadId: string) => {
  for (let attempt = 0; attempt < 2; attempt++)
    try {
      await api.stopThread(productId, threadId);
      return true;
    } catch {}
  return false;
};
/** A stopped or failed turn leaves a half-written assistant message; it is not an answer. */
export const dropIncomplete = (messages: UIMessage[]) => {
  const last = messages.at(-1);
  return last?.role === "assistant" && !hasAnswer(last)
    ? messages.slice(0, -1)
    : messages;
};
