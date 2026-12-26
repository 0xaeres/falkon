import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import type { ThreadSummary } from "@falkon/contracts";
import { Button } from "@/components/ui/button";
import { useMinute } from "@/features/status/use-minute";
import { relativeTime } from "@/lib/format";
import { QuestionRow, QuestionRows } from "./question-row";

/** Ask before a question: the box on the horizon, and somewhere to start. */
export function Home({
  productId,
  starters: [first, ...more],
  recent,
  typing,
  onScroll,
  composer,
  onAsk,
}: {
  productId: string;
  starters: string[];
  recent: ThreadSummary[];
  /** The box has text, so its send button is the one to press. */
  typing: boolean;
  onScroll: (top: number) => void;
  composer: ReactNode;
  onAsk: (question: string) => void;
}) {
  const firstVisit = recent.length === 0;
  const now = useMinute();
  return (
    <div
      className="min-h-0 flex-1 overflow-y-auto"
      onScroll={(event) => onScroll(event.currentTarget.scrollTop)}
    >
      <div className="mx-auto flex max-w-[45rem] flex-col px-4 pb-10 md:px-6">
        {/* The box sits across the line, whatever is above it. */}
        <div className="flex min-h-[calc(var(--home-line)-3.75rem)] flex-col items-center justify-end gap-3 pt-6 pb-8 text-center">
          <h1 className="display text-[1.75rem] leading-[1.12] md:text-[2.5rem]">
            {firstVisit ? "Ask your codebase anything" : "What do you want to understand?"}
          </h1>
          {firstVisit && (
            <p className="max-w-[34rem] text-base text-pretty">
              Falkon reads your team’s code and answers in plain words. Every claim links to the exact line it came from, and when it can’t
              find proof, it says so.
            </p>
          )}
        </div>
        {composer}
        <div className="mt-10 grid animate-in gap-8 duration-500 fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none">
          {firstVisit ? (
            <>
              <div className="grid justify-items-center gap-3 text-center">
                <Button
                  size="lg"
                  variant={typing ? "outline" : "default"}
                  className="h-auto min-h-12 max-w-full py-3 whitespace-normal"
                  onClick={() => onAsk(first)}
                >
                  <span className="min-w-0 text-pretty [overflow-wrap:anywhere]">Try it: “{first}”</span>
                  <ArrowRight />
                </Button>
                <p className="text-[0.8125rem] text-muted-foreground">Nothing in your code is changed.</p>
              </div>
              <QuestionRows title="Or start with one of these">
                {more.map((text) => (
                  <QuestionRow key={text} text={text} onAsk={() => onAsk(text)} />
                ))}
              </QuestionRows>
            </>
          ) : (
            <>
              <QuestionRows title="Good places to start">
                {[first, ...more].map((text) => (
                  <QuestionRow key={text} text={text} onAsk={() => onAsk(text)} />
                ))}
              </QuestionRows>
              <QuestionRows title="Pick up where you left off">
                {recent.slice(0, 3).map((thread) => (
                  <QuestionRow
                    key={thread.id}
                    text={thread.title}
                    note={relativeTime(new Date(thread.updatedAt).toISOString(), now)}
                    href={`/${productId}/chat/${thread.id}`}
                  />
                ))}
              </QuestionRows>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
