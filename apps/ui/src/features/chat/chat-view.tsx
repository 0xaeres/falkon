"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import type { StickToBottomContext } from "use-stick-to-bottom";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { useWorkspace } from "@/components/layout/workspace-shell";
import { UNANSWERED } from "@/components/layout/nav";
import { draft } from "@/components/layout/draft";
import { Horizon } from "@/components/layout/horizon";
import { showError } from "@/components/layout/shell/messages";
import { ErrorState, Notice } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { tryCopy } from "@/features/connect/copy";
import { RefreshCw } from "lucide-react";
import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import { isStill } from "@/lib/still";
import { ApiError, api, keys } from "@/lib/api/client";
import { chatTransport } from "@/lib/api/chat-transport";
import {
  answersToMessages,
  messagesToAnswers,
  type Answer,
  type Status,
  type Thread,
} from "@falkon/contracts";
import { settleThread, useResumeWatchdog } from "./resume-watchdog";
import {
  announcement,
  answerText,
  discardable,
  dropIncomplete,
  filesRead,
  firstCited,
  hasAnswer,
  isWide,
  preview,
  refused,
  restoreText,
  searched,
  settledMessages,
  stableAnswers,
  stopOnServer,
  subscribeWide,
  withAsked,
  mergeReload,
} from "./lib/answer";
import { firstQuestion } from "./lib/first-question";
import { createThreadMaker } from "./lib/new-thread";
import { readable } from "./lib/reading";
import { starters } from "./lib/suggestions";
import { AskMotion } from "./motion";
import { AskFrame } from "./components/ask-frame";
import { ChatSkeleton } from "./components/chat-skeleton";
import { Composer } from "./components/composer";
import { Home } from "./components/home";
import { Progress } from "./components/progress";
import { Reading } from "./components/reading";
import { SourcesSheet } from "./components/sources";
import { AnswerBody, SourcesBeside, Turn } from "./components/turn";
import { Writing } from "./components/writing";

type Session = {
  key: number;
  /** The thread it opened with; none for a new question. */
  start?: string;
  /** The thread the address bar names now. */
  at?: string;
  /** The thread this session made for its first question. */
  made?: string;
};

/**
 * Ask, mounted once for `/chat` and `/chat/<id>`: a new question keeps its session, and everything on screen, when its
 * address becomes the thread it made. Any other change of address starts another session.
 */
export function Ask() {
  const at = /^\/[^/]+\/chat\/([^/]+)/.exec(usePathname())?.[1];
  const [session, setSession] = useState<Session>({ key: 0, start: at, at });
  let current = session;
  if (at !== session.at) {
    current =
      at && at === session.made
        ? { ...session, at }
        : { key: session.key + 1, start: at, at };
    setSession(current);
  }
  const { key } = current;
  const onMade = useCallback(
    (made?: string) => setSession((now) => (now.key === key ? { ...now, made } : now)),
    [key],
  );
  const onFresh = useCallback(
    () => setSession((now) => (now.key === key ? { key: key + 1 } : now)),
    [key],
  );
  return (
    <ChatView
      key={key}
      threadId={current.start}
      at={current.at}
      onMade={onMade}
      onFresh={onFresh}
    />
  );
}

export function ChatView({
  threadId,
  at = threadId,
  onMade,
  onFresh,
}: {
  threadId?: string;
  at?: string;
  onMade?: (threadId?: string) => void;
  /** Starts a new question in place of this conversation. */
  onFresh?: () => void;
}) {
  const { product, status, statusError, refreshStatus, threads } =
    useWorkspace();
  const {
    data: thread,
    error: threadError,
    mutate: refreshThread,
  } = useSWR(threadId ? keys.thread(product.id, threadId) : null, api.thread);
  if (statusError)
    return (
      <ErrorState error={statusError} retry={() => void refreshStatus()} />
    );
  if (threadError)
    return (
      <ErrorState error={threadError} retry={() => void refreshThread()} />
    );
  if (!status || (threadId && !thread) || (!threadId && !threads))
    return <ChatSkeleton home={!threadId} />;
  return (
    <AskMotion>
      <ChatSession
        threadId={threadId}
        at={at}
        thread={thread}
        status={status}
        refreshThread={() => refreshThread()}
        onMade={onMade}
        onFresh={onFresh}
      />
    </AskMotion>
  );
}

type Finished = { messages: UIMessage[]; isAbort: boolean; isError: boolean };

/** One conversation. The stored answers seed `useChat` once; from then on its messages are what is shown. */
function ChatSession({
  threadId,
  at,
  thread,
  status,
  refreshThread,
  onMade,
  onFresh,
}: {
  threadId?: string;
  at?: string;
  thread?: Thread;
  status: Status;
  refreshThread: () => Promise<Thread | undefined>;
  onMade?: (threadId?: string) => void;
  onFresh?: () => void;
}) {
  const { product, threads, tester } = useWorkspace();
  const { mutate } = useSWRConfig();
  const router = useRouter();
  // A first question this page could not send is offered again in the box.
  const [question, setQuestion] = useState(() =>
    threadId ? "" : firstQuestion.left(product.id),
  );
  const [pendingQuestion, setPendingQuestion] = useState("");
  const [creating, setCreating] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [notice, setNotice] = useState<{ title: string; text: string }>();
  // The one open source: null is the newest answer's first, an id of null is none.
  const [selection, setSelection] = useState<{
    answerId: string;
    sourceId: number | null;
  } | null>(null);
  const [sheet, setSheet] = useState(false);
  const [copied, setCopied] = useState("");
  const [said, setSaid] = useState("");
  // Counts the questions sent, so each one moves the view and the keyboard once.
  const [asking, setAsking] = useState(0);
  // The thread a new question became, once its first answer ended.
  const [landed, setLanded] = useState<string>();
  const chosen = useSyncExternalStore(
    firstQuestion.subscribe,
    () => firstQuestion.text(product.id),
    () => "",
  );
  const due = useSyncExternalStore(
    firstQuestion.subscribe,
    () => firstQuestion.due(product.id),
    () => "",
  );
  // The first question this session sends or offers, while it is still stored in the browser.
  const waiting = useRef(question);
  // The message on its way is that question: a refusal puts it back.
  const carried = useRef(false);
  const sent = useRef("");
  const target = useRef(threadId);
  const created = useRef(false);
  const finished = useRef<(done: Finished) => void>(undefined);
  const composer = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const horizon = useRef<HTMLDivElement>(null);
  const scroller = useRef<StickToBottomContext>(null);
  // Seeds the first render only.
  const initial = useMemo(
    () => answersToMessages(thread?.answers ?? []) as UIMessage[],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const resumed = useRef<() => void>(undefined);
  const transport = useMemo(() => chatTransport(product.id, () => resumed.current?.()), [product.id]);
  const onError = useRef<(error: Error) => void>(undefined);
  const chat = useChat({
    id: threadId ?? "new-thread",
    messages: initial,
    transport,
    // A page opened on a thread whose answer is still being written picks it up.
    resume: !!threadId,
    onError: (error) => onError.current?.(error),
    onFinish: (done) => finished.current?.(done),
    // At most about 20 redraws a second while streaming. Status and errors are not delayed.
    experimental_throttle: 50,
  });
  // The rendered `chat.messages` can trail the chat by one throttle wait; the setter reads it as it is now.
  const liveMessages = () => {
    let live = chat.messages;
    chat.setMessages((messages) => (live = messages));
    return live;
  };
  // A dropped connection does not end the answer: the watchdog resumes it until it ends or Stop.
  const [toAnswers] = useState(() => stableAnswers());
  // Removes a thread nobody can use, so no empty one stays in the list.
  const discard = (id: string) =>
    void api
      .deleteThread(product.id, id)
      .catch(() => undefined)
      .finally(() => void mutate(keys.threads(product.id)));
  const [threadMaker] = useState(() =>
    createThreadMaker({ create: () => api.newThread(product.id), discard }),
  );
  const watch = useResumeWatchdog({
    resume: () => chat.resumeStream({ body: { threadId: target.current } }),
    drop: () => chat.setMessages(dropIncomplete),
    answers: () =>
      messagesToAnswers(product.id, dropIncomplete(liveMessages())).length,
    settle: (before) =>
      settleThread(
        () => api.thread(keys.thread(product.id, target.current!)),
        before,
        (messages) => {
          chat.setMessages(messages);
          chat.clearError();
          finished.current?.({ messages, isAbort: false, isError: false });
        },
      ),
    giveUp: () =>
      finished.current?.({
        messages: dropIncomplete(liveMessages()),
        isAbort: false,
        isError: true,
      }),
  });
  useEffect(() => {
    // Opened while an answer is being written: it gets its own turn, with progress, and the view goes to it.
    resumed.current = () => {
      if (sent.current) return;
      chat.setMessages(withAsked);
      setSelection(null);
      setAsking((n) => n + 1);
    };
    onError.current = (error) => {
      // A refused send (model unavailable) stored nothing: the text goes back to the composer.
      const active = watch.active();
      if (carried.current && !active && refused(error)) {
        waiting.current = sent.current;
        firstQuestion.putBack(product.id, sent.current);
      }
      carried.current = false;
      setQuestion((q) => restoreText(error, active, q, sent.current));
      watch.error(error);
    };
    finished.current = ({ messages, isAbort, isError }) => {
      const askedHere = !!sent.current;
      if (!isError && !isAbort) {
        watch.finish();
        sent.current = "";
      }
      if (isError && !isAbort && watch.active()) return;
      // A stopped turn keeps its question on the server: this thread is no longer disposable.
      if (isAbort) created.current = false;
      if (isError && discardable(created.current, messages)) {
        const id = target.current;
        target.current = undefined;
        created.current = false;
        onMade?.(undefined);
        if (id) discard(id);
      }
      if (isAbort || isError) return chat.setMessages(dropIncomplete(messages));
      setPendingQuestion("");
      const announce = (done: UIMessage[]) => {
        const answer = toAnswers(product.id, done).at(-1);
        if (answer) setSaid(announcement(answer));
      };
      void mutate(keys.threads(product.id));
      const reloaded = refreshThread();
      if (askedHere) announce(messages);
      // Picked up on page load: the chat holds the answer without its question, joined to the answer before it.
      // Show the stored thread, and announce from it.
      else
        void reloaded.then((stored) => {
          if (!stored) return;
          const all = answersToMessages(stored.answers) as UIMessage[];
          let sentSince = false;
          chat.setMessages((live) => {
            sentSince = live.length > messages.length;
            return mergeReload(live, all, messages.length);
          });
          // A newer question has its own announcement.
          if (!sentSince) announce(all);
        });
      setLanded(target.current);
    };
  });
  const lastMessage = chat.messages.at(-1);
  const inFlight = chat.status === "submitted" || chat.status === "streaming";
  const arrived = hasAnswer(lastMessage);
  // Working: asking, or waiting for the answer parts, which arrive just before the stream ends.
  const working = (creating || inFlight || watch.reconnecting) && !arrived;
  const busy = creating || inFlight || watch.reconnecting;
  const answers = toAnswers(
    product.id,
    settledMessages(chat.messages, inFlight && !arrived),
  );
  const streamText = working ? preview(lastMessage) : "";
  const files = working ? filesRead(lastMessage) : 0;
  const failure: { title: string; text: string } | undefined =
    watch.reconnecting
      ? undefined
      : stopped
        ? {
            title: "You stopped this answer",
            text: "Your question is kept. Ask it again when you are ready.",
          }
        : (notice ??
          (chat.error && {
            title: "The answer didn’t arrive",
            text:
              chat.error instanceof ApiError
                ? chat.error.message
                : "Your question is kept; try again.",
          }));
  const pending = working || (!!pendingQuestion && !!failure);
  const asked = useMemo(() => answers.map((answer) => answer.question), [answers]);
  const newest = answers.at(-1);
  // A finished answer opens on its first cited source; opening another one, here or in an older answer, closes it.
  const open: { answerId?: string; sourceId: number | null } = selection ??
    (newest && !pending
      ? { answerId: newest.id, sourceId: firstCited(newest) ?? null }
      : { sourceId: null });
  const openAnswer = answers.find((answer) => answer.id === open.answerId);
  const activeIn = (answer: Answer) =>
    answer.id === open.answerId ? open.sourceId : null;
  // Screens too narrow for sources beside the answer show them in a sheet.
  const wide = useSyncExternalStore(subscribeWide, isWide, () => true);
  const home = !answers.length && !pending;
  // Before the first index, and until a question chosen then is on its way.
  const reading =
    home && (!status.generation || (!at && !!chosen));
  async function send(value = question) {
    const text = value.trim();
    if (!text || busy || threadMaker.making() || !status.generation) return;
    if (waiting.current === text && !firstQuestion.left(product.id)) {
      showError("This question was already asked or removed in another tab.");
      onFresh?.();
      return;
    }
    carried.current = false;
    setNotice(undefined);
    setStopped(false);
    setPendingQuestion(text);
    sent.current = text;
    setQuestion("");
    setSelection(null);
    setSheet(false);
    setSaid("");
    setAsking((n) => n + 1);
    if (!target.current) {
      setCreating(true);
      let lost = false;
      try {
        const id = await threadMaker.make(async () => {
          if (!waiting.current) return true;
          // Out of the browser's storage just before it goes to the engine: from here on it is never sent by itself again.
          const mine = await firstQuestion.take(product.id);
          carried.current = waiting.current === text;
          waiting.current = "";
          lost = carried.current && !mine;
          return !lost;
        });
        // Another tab was faster, or Stop was pressed: nothing is sent.
        if (lost) onFresh?.();
        if (!id) return;
        target.current = id;
        created.current = true;
        onMade?.(id);
        void mutate(keys.threads(product.id));
      } catch (failure) {
        setNotice({
          title: "The answer didn’t arrive",
          text:
            failure instanceof Error
              ? failure.message
              : "Your question is kept; try again.",
        });
        return;
      } finally {
        if (!threadMaker.making()) setCreating(false);
      }
    }
    await chat.sendMessage({ text }, { body: { threadId: target.current } });
  }
  async function copy(answer: Answer) {
    if ((await tryCopy(answerText(answer))) === "copied") setCopied(answer.id);
    else showError("Your browser blocked copying. Select the answer text to copy it.");
  }
  /** The person decided against the stored first question: no reload may send it. */
  function forget() {
    if (waiting.current) firstQuestion.remove(product.id);
    waiting.current = "";
  }
  function stop() {
    setStopped(true);
    watch.cancel();
    if (threadMaker.cancel()) {
      setCreating(false);
      forget();
    }
    // The server keeps writing unless told: Stop ends it, keeping the question only.
    created.current = false;
    if (target.current)
      void stopOnServer(product.id, target.current).then((ok) => {
        if (ok) return;
        setStopped(false);
        setNotice({
          title: "Couldn’t stop the answer",
          text: "It may still finish in this thread.",
        });
      });
    void chat.stop();
  }
  function cite(answer: Answer, id: number) {
    // Beside the answer, the open source closes with a second press; a sheet has its own close button.
    const again = isWide() && activeIn(answer) === id;
    setSelection({ answerId: answer.id, sourceId: again ? null : id });
    if (!isWide()) setSheet(true);
  }

  // What the finished answers call. They are drawn once: a stream redraws the page many times a second, not them.
  const latest = useRef({ send, copy, cite });
  useEffect(() => {
    latest.current = { send, copy, cite };
  });
  const [act] = useState(() => ({
    ask: (text: string) => void latest.current.send(text),
    copy: (answer: Answer) => void latest.current.copy(answer),
    cite: (answer: Answer, id: number) => latest.current.cite(answer, id),
    show: (answer: Answer) =>
      latest.current.cite(answer, firstCited(answer) ?? answer.evidence[0].id),
  }));

  const leaving = useRef(false);
  const indexed = !!status.generation;
  const taken = pending || answers.length > 0;
  // A question typed in the command menu, or an empty one from "New question", while the address is Ask itself.
  useEffect(() => {
    if (at) return;
    return draft.listen(product.id, (text) => {
      if (taken) {
        leaving.current = true;
        onFresh?.();
        return false;
      }
      if (text && !indexed) firstQuestion.choose(product.id, text);
      else if (text) act.ask(text);
      else composer.current?.focus();
    });
  }, [at, product.id, taken, indexed, onFresh, act]);
  // The first index is ready: the question chosen while waiting is asked, once, by the tab on screen.
  useEffect(() => {
    if (at || taken || !indexed || !due || threadMaker.making()) return;
    const text = firstQuestion.start(product.id);
    if (!text) return;
    waiting.current = text;
    act.ask(text);
  }, [at, taken, indexed, due, product.id, act, threadMaker]);
  // The address follows the thread. An effect, so an answer that ends after the person left Ask does not pull them back.
  useEffect(() => {
    if (!threadId && landed && landed !== at && !leaving.current)
      router.replace(`/${product.id}/chat/${landed}`);
  }, [threadId, landed, at, product.id, router]);
  // Asking moves the view and the keyboard to the new question.
  useEffect(() => {
    if (!asking || !pending) return;
    if (horizon.current) horizon.current.style.transform = "";
    heading.current?.focus({ preventScroll: true });
    void scroller.current?.scrollToBottom(isStill() ? "instant" : undefined);
  }, [asking, pending]);
  // The view follows the words, not what is added below them when the answer lands.
  useLayoutEffect(() => {
    if (asking && !busy) scroller.current?.stopScroll();
  }, [asking, busy]);
  // After an answer the box is next, unless the person has moved on to something else on the page.
  useEffect(() => {
    const on = document.activeElement;
    if (asking && !busy && (on === document.body || on === heading.current))
      composer.current?.focus({ preventScroll: true });
  }, [asking, busy]);
  // A thread opened directly starts at its newest question.
  useEffect(() => {
    const view = scroller.current?.scrollRef.current;
    const question = heading.current?.closest("article");
    // Not scrollIntoView: it would also scroll the page around the conversation.
    if (view && question)
      view.scrollBy(0, question.getBoundingClientRect().top - view.getBoundingClientRect().top);
    else if (document.activeElement === document.body && matchMedia("(pointer: fine)").matches)
      composer.current?.focus({ preventScroll: true });
  }, []);

  const [suggested] = useState(() => starters(product.repositories));
  const box = (
    <Composer
      product={product}
      status={status}
      question={question}
      busy={busy}
      compact={!home}
      boxRef={composer}
      onQuestion={(value) => {
        setQuestion(value);
        if (!value) forget();
      }}
      onSend={() => void send()}
      onStop={stop}
    />
  );
  return (
    <AskFrame>
      <Horizon at={home && !reading ? "home" : "foot"} ref={horizon} />
      {/* One quiet voice: that an answer is being written, and the answer once, when it is done. */}
      <p className="sr-only" role="status">
        {working ? "Falkon is answering. Use Stop to cancel." : said}
      </p>
      {reading ? (
        <Reading
          product={product}
          status={status}
          chosen={chosen}
          tester={tester}
          onChoose={(text) => firstQuestion.choose(product.id, text)}
        />
      ) : home ? (
        <Home
          productId={product.id}
          starters={suggested}
          recent={(threads ?? []).filter((thread) => thread.title !== UNANSWERED)}
          typing={!!question.trim()}
          onScroll={(top) => {
            // The horizon belongs to the box: it scrolls along with it.
            if (horizon.current) horizon.current.style.transform = `translateY(${-top}px)`;
          }}
          composer={box}
          onAsk={act.ask}
        />
      ) : (
        <>
          <section aria-label="Conversation" className="ask-scroll flex min-h-0 flex-1 flex-col">
            {/* A size container, so a turn can be as tall as the view; not a log, which would be read out word by word. */}
            <Conversation
              contextRef={scroller}
              initial={false}
              role={undefined}
              className="[container-type:size]"
            >
              <ConversationContent className="gap-0 p-0">
                {[
                  ...answers.map((answer, index) => {
                    const last = index === answers.length - 1 && !pending;
                    return (
                      <Turn
                        key={index}
                        question={answer.question}
                        first={index === 0}
                        newest={last}
                        headingRef={last ? heading : undefined}
                        aside={
                          answer.evidence.length > 0 && (
                            <SourcesBeside
                              answer={answer}
                              open={activeIn(answer)}
                              onOpen={(id) => cite(answer, id)}
                            />
                          )
                        }
                      >
                        <AnswerBody
                          answer={answer}
                          newest={last}
                          typing={last && !!question.trim()}
                          newIndex={
                            index > 0 &&
                            answers[index - 1].generation !== answer.generation
                          }
                          asked={asked}
                          copied={copied === answer.id}
                          active={activeIn(answer)}
                          productName={product.name}
                          onCopy={act.copy}
                          onCite={act.cite}
                          onShow={act.show}
                          onAsk={act.ask}
                        />
                      </Turn>
                    );
                  }),
                  // In the same list: when the answer lands, it takes over this turn, not a new one.
                  pending && (
                    <Turn
                      key={answers.length}
                      question={pendingQuestion || "Falkon is answering your question"}
                      first={!answers.length}
                      newest
                      headingRef={heading}
                    >
                      {working && (
                        <>
                          <Progress
                            repositories={
                              readable(product) || product.repositories.length
                            }
                            searching={searched(lastMessage)}
                            files={files}
                            writing={!!streamText}
                            reconnecting={watch.reconnecting}
                          />
                          <Writing text={streamText} />
                        </>
                      )}
                      {failure && !working && (
                        <Notice
                          tone={stopped ? "" : "err"}
                          title={failure.title}
                          className="max-w-[68ch]"
                        >
                          <p>{failure.text}</p>
                          {pendingQuestion && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="mt-2"
                              disabled={busy}
                              onClick={() => void send(pendingQuestion)}
                            >
                              <RefreshCw data-icon="inline-start" />
                              {stopped ? "Ask again" : "Retry"}
                            </Button>
                          )}
                        </Notice>
                      )}
                    </Turn>
                  ),
                ]}
                {!pending && failure && (
                  <div className="mx-auto w-full max-w-[45rem] px-4 pb-8 md:px-6 xl:max-w-[76rem]">
                    <Notice tone="err" title={failure.title}>
                      <p>{failure.text}</p>
                    </Notice>
                  </div>
                )}
              </ConversationContent>
              <ConversationScrollButton
                aria-label="Scroll to latest"
                className="max-md:right-3 max-md:left-auto max-md:translate-x-0"
              />
            </Conversation>
          </section>
          <div className="mx-auto w-full max-w-[45rem] shrink-0 px-3 pt-1 pb-3 md:px-6 md:pb-7 xl:max-w-[76rem] xl:pr-[30.5rem]">
            {box}
          </div>
        </>
      )}
      <SourcesSheet
        answer={openAnswer}
        source={open.sourceId}
        open={sheet && !wide}
        onOpen={(id) =>
          openAnswer &&
          setSelection({
            answerId: openAnswer.id,
            sourceId: id === open.sourceId ? null : id,
          })
        }
        onClose={() => setSheet(false)}
      />
    </AskFrame>
  );
}
