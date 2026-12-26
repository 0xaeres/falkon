import { memo, useMemo, type ReactNode, type Ref } from "react";
import { ArrowRight, Check, Copy, FileText, Info } from "lucide-react";
import { ABSTENTION_INCOMPLETE, type Answer } from "@falkon/contracts";
import { Mark } from "@/components/ui/brand";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { checkedLine, isCapNote, unseen } from "../lib/answer";
import { followUps } from "../lib/suggestions";
import { Markdown } from "../markdown";
import { CiteNumber } from "./cite-number";
import { QuestionRow, QuestionRows } from "./question-row";
import { ReplyBody } from "./reply-body";
import { Sources, sourcesTitle } from "./sources";
import { Unseen } from "./unseen";

/** One question and what came of it, on the same grid from the moment it is asked: the answer replaces the progress in place. */
export function Turn({
  question,
  first,
  newest,
  headingRef,
  aside,
  children,
}: {
  question: string;
  first: boolean;
  newest: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const Heading = first ? "h1" : "h2";
  return (
    <article
      className={cn(
        "mx-auto grid w-full max-w-[45rem] content-start gap-x-12 px-4 pt-8 pb-10 md:px-6 md:pt-16 xl:max-w-[76rem] xl:grid-cols-[minmax(0,1fr)_26rem]",
        // Tall enough for the newest question to sit at the top of the page.
        newest && "min-h-[100cqh]",
        !first && "border-t",
      )}
    >
      <div className="grid min-w-0 content-start gap-6">
        <Heading
          ref={headingRef}
          tabIndex={-1}
          className={cn(
            "whitespace-pre-wrap outline-none [overflow-wrap:anywhere]",
            question.length > 320
              ? "text-base leading-7 font-medium text-pretty"
              : question.length > 120
                ? "display text-xl leading-snug"
                : "display text-2xl leading-tight md:text-[2rem]",
          )}
        >
          {question}
        </Heading>
        {children}
      </div>
      {aside}
    </article>
  );
}

/** A finished answer: how it was checked, the words with their proof, what Falkon could not see, and where to go next. */
export const AnswerBody = memo(function AnswerBody({
  answer,
  newest,
  typing = false,
  newIndex,
  asked,
  copied,
  active,
  productName,
  onCopy,
  onCite,
  onShow,
  onAsk,
}: {
  answer: Answer;
  newest: boolean;
  /** The question box has text, so its send button is the warm one. */
  typing?: boolean;
  newIndex: boolean;
  /** The questions of this conversation, so none is suggested again. */
  asked: string[];
  copied: boolean;
  /** The open source, if it belongs to this answer. */
  active: number | null;
  productName: string;
  onCopy: (answer: Answer) => void;
  onCite: (answer: Answer, id: number) => void;
  onShow: (answer: Answer) => void;
  onAsk: (question: string) => void;
}) {
  const next = useMemo(() => (newest ? followUps(answer, asked) : []), [newest, answer, asked]);
  const checked = checkedLine(answer);
  const gaps = unseen(answer);
  const citation = (id: number) => (
    <button
      key={id}
      type="button"
      className="relative -top-0.5 mx-0.5 inline-block rounded-md align-middle after:absolute after:-inset-2"
      aria-label={`Read source ${id}`}
      aria-pressed={active === id}
      onClick={() => onCite(answer, id)}
    >
      <CiteNumber id={id} active={active === id} />
    </button>
  );
  return (
    <>
      <div className="flex min-h-8 items-center gap-2.5 text-sm text-muted-foreground">
        <span className="shrink-0 text-foreground">
          <Mark size={18} />
        </span>
        <p className="min-w-0 flex-1">
          {checked || "Reply"}
          {newIndex && ". Falkon read your code again before this answer"}
        </p>
        <Button variant="ghost" size="sm" aria-label="Copy answer" onClick={() => onCopy(answer)}>
          {copied ? <Check /> : <Copy />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {answer.kind === "reply" ? (
        <ReplyBody answer={answer} onAsk={onAsk} />
      ) : answer.kind === "abstention" ? (
        <Refusal answer={answer} productName={productName} warm={newest && !typing} onAsk={onAsk} />
      ) : (
        <div className="answer-prose">
          {answer.paragraphs.map((paragraph, index) => {
            const citations = Object.fromEntries(paragraph.citations.map((id) => [id, citation(id)]));
            return (
              <div key={index} className="answer-para">
                <Markdown text={paragraph.text} citations={citations} lit={active} diagrams={answer.diagrams} />
                {paragraph.citations.filter((id) => !paragraph.text.includes(`[${id}]`)).map((id) => citations[id])}
              </div>
            );
          })}
        </div>
      )}
      {gaps.length > 0 && (
        <Unseen title="What Falkon couldn’t see">
          {gaps.map((gap) => (
            <p key={gap}>{gap}</p>
          ))}
        </Unseen>
      )}
      {answer.partialReasons.filter(isCapNote).map((reason) => (
        <p key={reason} className="flex items-start gap-1.5 text-[0.8125rem] text-faint">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          {reason}
        </p>
      ))}
      {answer.evidence.length > 0 && (
        <Button variant="outline" className="justify-self-start xl:hidden" onClick={() => onShow(answer)}>
          <FileText />
          {answer.kind === "abstention"
            ? "Show what Falkon did find"
            : answer.evidence.length === 1
              ? "Show the source"
              : `Show the ${answer.evidence.length} sources`}
        </Button>
      )}
      {next.length > 0 && (
        <div className="-mx-4 mt-2">
          <QuestionRows title="Ask next">
            {next.map((text) => (
              <QuestionRow key={text} text={text} onAsk={() => onAsk(text)} />
            ))}
          </QuestionRows>
        </div>
      )}
    </>
  );
});

/** Falkon says why it will not answer, and what would help. An answer that was cut off is not a refusal: it can be asked again. */
function Refusal({ answer, productName, warm, onAsk }: { answer: Answer; productName: string; warm: boolean; onAsk: (question: string) => void }) {
  if (answer.abstention === ABSTENTION_INCOMPLETE)
    return (
      <>
        <Unseen title="This answer did not finish">
          <p>Falkon stopped before it had enough to show you. Asking again usually works.</p>
        </Unseen>
        <Button variant={warm ? "default" : "outline"} className="justify-self-start" onClick={() => onAsk(answer.question)}>
          Ask again <ArrowRight />
        </Button>
      </>
    );
  const advice = answer.suggestions.length
    ? answer.suggestions
    : [
        "Name the file, service or feature you mean. A narrower question is easier to prove.",
        `If the answer lives in a repository that is not part of ${productName}, that repository has to be added first.`,
      ];
  return (
    <>
      <Unseen title="Falkon isn’t answering this one">
        <div className="[&_:where(p,ul,ol)]:mt-2 [&_:where(p,ul,ol)]:first:mt-0 [&_ol]:list-decimal [&_ul]:list-disc [&_:is(ol,ul)]:pl-5">
          <Markdown text={answer.abstention ?? "There is not enough proof in your code to answer this without guessing."} />
        </div>
      </Unseen>
      <section className="grid max-w-[68ch] gap-3">
        <h3 className="text-[0.8125rem] text-muted-foreground">What you can try</h3>
        <ul className="grid list-disc gap-2.5 pl-5 text-[0.9375rem] leading-6 marker:text-faint">
          {advice.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </section>
    </>
  );
}

/** The sources beside an answer, on screens wide enough for both. */
export function SourcesBeside({ answer, open, onOpen }: { answer: Answer; open: number | null; onOpen: (id: number) => void }) {
  return (
    <aside aria-label="Sources" className="hidden min-w-0 xl:block">
      <div className="sticky top-0 -mx-1 grid max-h-[100cqh] animate-in gap-3 overflow-y-auto px-1 pb-4 duration-500 fade-in-0 slide-in-from-right-4 motion-reduce:animate-none md:-mt-16 md:pt-16">
        <h3 className="text-[0.8125rem] text-muted-foreground">{sourcesTitle(answer)}</h3>
        <Sources answer={answer} open={open} onOpen={onOpen} />
      </div>
    </aside>
  );
}
