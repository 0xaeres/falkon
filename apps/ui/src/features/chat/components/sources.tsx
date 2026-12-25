import { useRef, useState } from "react";
import * as m from "motion/react-m";
import { Check, Copy, ExternalLink, X } from "lucide-react";
import type { Answer, Evidence } from "@falkon/contracts";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { tryCopy } from "@/features/connect/copy";
import { cn } from "@/lib/utils";
import { CiteNumber } from "./cite-number";
import { CodeLine } from "./code-line";

export const sourcesTitle = (answer: Answer) =>
  answer.kind === "abstention" ? "What Falkon did find" : "Where this comes from";

const lastLine = (source: Evidence) => source.startLine + source.code.length - 1;
/** What Copy carries: the lines, then where they are from, to the exact revision. */
export const sourceText = (source: Evidence) =>
  `${source.code.join("\n")}\n\n${source.repository} ${source.path}, lines ${source.startLine} to ${lastLine(source)}${source.revision && `, at ${source.revision}`}`;

/** The sources of one answer, one open at a time. */
export function Sources({ answer, open, onOpen }: { answer: Answer; open: number | null; onOpen: (id: number) => void }) {
  return (
    <ul className="grid gap-3">
      {answer.evidence.map((source) => (
        <Source key={source.id} source={source} open={source.id === open} moves={open} onOpen={() => onOpen(source.id)} />
      ))}
    </ul>
  );
}

/** Closed it is a name; open it is the exact lines, with the proof lit. */
function Source({ source, open, moves, onOpen }: { source: Evidence; open: boolean; moves: number | null; onOpen: () => void }) {
  return (
    <m.li
      layout="position"
      layoutDependency={moves}
      className={cn("min-w-0 overflow-hidden rounded-xl border transition-colors duration-300", open ? "border-input bg-card" : "bg-card/60 hover:bg-card")}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-expanded={open}
        aria-label={`Source ${source.id}: ${source.path.split("/").pop()} in ${source.repository}`}
        className="flex w-full items-center gap-3 px-4 py-3 text-left -outline-offset-2"
      >
        <CiteNumber id={source.id} active={open} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{source.path.split("/").pop()}</span>
          <span className="block truncate text-[0.8125rem] text-muted-foreground" title={source.repository}>
            {source.repository.split("/").pop()}, line {source.highlightedLines[0] ?? source.startLine}
          </span>
        </span>
      </button>
      {open && (
        <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }}>
          <Code source={source} />
          <div className="grid gap-1 border-t px-4 pt-2.5 pb-1.5">
            <p className="font-mono text-xs break-all text-muted-foreground">{source.path}</p>
            <div className="flex flex-wrap items-center gap-x-1">
              <p className="min-w-0 flex-1 truncate text-xs text-faint">
                Lines {source.startLine} to {lastLine(source)}
                {source.revision && (
                  <>
                    {" at "}
                    <Revision id={source.revision} />
                  </>
                )}
              </p>
              {source.sourceUrl && (
                <Button asChild variant="ghost" size="sm" className="-mr-1 text-xs">
                  <a href={source.sourceUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink /> Open in code host
                  </a>
                </Button>
              )}
              <CopySource source={source} />
            </div>
          </div>
        </m.div>
      )}
    </m.li>
  );
}

/** Short on screen; whole in the title and for a screen reader. */
const Revision = ({ id }: { id: string }) =>
  id.length <= 10 ? (
    id
  ) : (
    <span title={id}>
      <span aria-hidden="true">{id.slice(0, 10)}</span>
      <span className="sr-only">{id}</span>
    </span>
  );

function CopySource({ source }: { source: Evidence }) {
  const [said, setSaid] = useState("");
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="-mr-2.5 text-xs"
        onClick={() =>
          void tryCopy(sourceText(source)).then((done) =>
            setSaid(done === "copied" ? "Copied" : "Copying is blocked. Select the lines to copy them."),
          )
        }
      >
        {said === "Copied" ? <Check /> : <Copy />}
        Copy
      </Button>
      <span role="status" className={cn(said && said !== "Copied" ? "basis-full pb-1.5 text-xs text-muted-foreground" : "sr-only")}>
        {said}
      </span>
    </>
  );
}

/** Brings the first lit line of a long excerpt into view, inside its own box only. */
const showProof = (box: HTMLDivElement | null) => {
  const lit = box?.querySelector<HTMLElement>("[data-lit]");
  if (box && lit) box.scrollTop = lit.offsetTop - box.clientHeight / 3;
};

function Code({ source }: { source: Evidence }) {
  return (
    <div
      ref={showProof}
      role="region"
      tabIndex={0}
      aria-label={`Code of source ${source.id}`}
      className="relative max-h-80 overflow-auto border-t bg-code py-3 -outline-offset-2"
    >
      <pre className="w-max min-w-full text-[0.8125rem] leading-6">
        {source.code.map((line, index) => {
          const n = source.startLine + index;
          const lit = source.highlightedLines.includes(n);
          return (
            <span key={n} data-lit={lit || undefined} className={cn("flex pr-4", lit ? "bg-primary/14" : "text-muted-foreground")}>
              <span className={cn("w-13 shrink-0 pr-4 text-right tabular-nums select-none", lit ? "text-primary" : "text-faint")} aria-hidden="true">
                {n}
              </span>
              <code className="whitespace-pre">
                <CodeLine line={line} />
                {"\n"}
              </code>
            </span>
          );
        })}
      </pre>
    </div>
  );
}

/** The sources on a screen too narrow to hold them beside the answer. Opens only when asked to. */
export function SourcesSheet({
  answer,
  source,
  open,
  onOpen,
  onClose,
}: {
  answer?: Answer;
  source: number | null;
  open: boolean;
  onOpen: (id: number) => void;
  onClose: () => void;
}) {
  const opener = useRef<Element | null>(null);
  return (
    <Sheet open={open && !!answer} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="max-h-[85dvh] gap-0 rounded-t-2xl"
        onOpenAutoFocus={() => {
          opener.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
        }}
      >
        {answer && (
          <>
            <header className="flex items-start gap-3 pt-3 pr-2 pb-3 pl-4">
              <div className="min-w-0 flex-1 pt-1.5">
                <SheetTitle className="text-base font-medium">{sourcesTitle(answer)}</SheetTitle>
                <SheetDescription className="text-[0.8125rem]">
                  {answer.kind === "abstention" ? "Falkon read this, but it doesn’t settle the question." : "The lit lines are the proof."}
                </SheetDescription>
              </div>
              <SheetClose asChild>
                <Button variant="ghost" size="icon" className="size-11" aria-label="Close the sources">
                  <X />
                </Button>
              </SheetClose>
            </header>
            <div className="min-h-0 overflow-y-auto px-4 pb-6">
              <Sources answer={answer} open={source} onOpen={onOpen} />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
