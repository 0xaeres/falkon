import type { Ref } from "react";
import * as m from "motion/react-m";
import { ArrowUp, Square } from "lucide-react";
import type { Product, Status } from "@falkon/contracts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { RepositoryCount } from "./repository-count";

/**
 * The question box: large on the first screen, one line at the foot of an answer. Both carry the same `layoutId`, so asking
 * makes it travel. Disabled until the first index exists; Stop while an answer is written.
 */
export function Composer({
  product,
  status,
  question,
  busy,
  compact = false,
  boxRef,
  onQuestion,
  onSend,
  onStop,
}: {
  product: Product;
  status: Status;
  question: string;
  busy: boolean;
  compact?: boolean;
  boxRef: Ref<HTMLTextAreaElement>;
  onQuestion: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
}) {
  const ready = !!status.generation;
  return (
    <m.form
      layoutId="question-box"
      layoutDependency={compact}
      style={{ borderRadius: 22 }}
      aria-label="Ask a question"
      className="glass w-full transition-[border-color] duration-300 focus-within:border-primary"
      onSubmit={(event) => {
        event.preventDefault();
        onSend();
      }}
      onClick={(event) => {
        // The whole box is the field, except its own buttons.
        if (!(event.target as Element).closest("button")) event.currentTarget.querySelector("textarea")?.focus();
      }}
    >
      <m.div
        layout="position"
        layoutDependency={compact}
        className={cn("flex", compact ? "items-end gap-2 p-2 pl-5" : "flex-col gap-2 p-3 pt-4 pl-5")}
      >
        <textarea
          ref={boxRef}
          rows={1}
          value={question}
          maxLength={4000}
          disabled={!ready || busy}
          aria-label={`Ask about ${product.name}`}
          placeholder={
            !ready
              ? "You can ask when Falkon has read your code"
              : busy
                ? "Falkon is answering"
                : compact
                  ? "Ask a follow-up"
                  : `Ask about ${product.name}`
          }
          onChange={(event) => onQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }}
          className={cn(
            "field-sizing-content max-h-40 w-full min-w-0 resize-none bg-transparent text-[1.0625rem] leading-7 outline-none placeholder:text-muted-foreground",
            compact && "py-1.5",
          )}
        />
        <div className={cn("flex shrink-0 items-center gap-3", !compact && "justify-between")}>
          <RepositoryCount product={product} status={status} compact={compact} />
          {busy ? (
            <Button key="stop" variant="outline" className="rounded-full" onClick={onStop} aria-label="Stop answer" type="button">
              <Square className="size-3! fill-current" />
              Stop
            </Button>
          ) : (
            <Button key="send" type="submit" size="icon-lg" className="rounded-full" disabled={!question.trim() || !ready} aria-label="Send question">
              <ArrowUp />
            </Button>
          )}
        </div>
      </m.div>
    </m.form>
  );
}
