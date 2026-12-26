import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import type { Product, Status } from "@falkon/contracts";
import { Mark } from "@/components/ui/brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import { currentRepositories } from "@/features/status/repo-state";
import { readState } from "../lib/reading";
import { starters } from "../lib/suggestions";

const OPERATOR = "Ask whoever runs Falkon to look.";
const TONE = { green: "text-success", red: "text-destructive", blue: "text-foreground", "": "text-muted-foreground" };

/** Ask before the first index: how far Falkon is, and the first question chosen while waiting. */
export function Reading({
  product,
  status,
  chosen,
  tester = false,
  onChoose,
}: {
  product: Product;
  status: Status;
  /** The question kept for when the index is ready, or "". */
  chosen: string;
  /** Beta testers have no Settings and no retry. */
  tester?: boolean;
  onChoose: (question: string) => void;
}) {
  // Kept as first shown: the list must not reshuffle under the pointer as repositories finish.
  const [suggested] = useState(() => starters(product.repositories));
  const [own, setOwn] = useState("");
  // Arriving from setup, focus is nowhere: start at the heading. From a link, it stays on the link.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, []);
  const rows = currentRepositories(product, status).map((repo) => ({ repo, state: readState(repo, status) }));
  const skipped = rows.every(({ state }) => state.label === "Skipped");
  const failed = status.build === "failed" || skipped;
  // The engine can leave a repository at "indexing" when the build around it failed: nothing is being read.
  if (status.build === "failed")
    for (const row of rows) if (row.state.label === "Reading" || row.state.label === "Waiting") row.state = { label: "Not read", tone: "" };
  const options = chosen && !suggested.includes(chosen) ? [...suggested, chosen] : suggested;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-[38rem] gap-10 px-4 pt-8 pb-16 md:px-6 md:pt-[9cqh]">
        <header className="grid justify-items-start gap-4">
          <Mark size={44} loading={!failed} />
          <h1 ref={heading} tabIndex={-1} className="display rounded-sm text-[1.75rem] leading-tight outline-none md:text-[2.25rem]">
            {skipped ? "There is nothing to read yet" : failed ? "Falkon couldn’t read your code" : "Reading your code"}
          </h1>
          <p role="status" className="max-w-[56ch] text-base leading-7 text-muted-foreground">
            {skipped
              ? `Every repository was skipped, so there is nothing to answer from. ${tester ? OPERATOR : "Index health shows why, and Settings is where you choose other repositories."}`
              : failed
                ? `None of the repositories could be read, so there is nothing to answer from yet. ${tester ? OPERATOR : "Index health shows what went wrong and lets you try again."}`
                : chosen
                  ? "Your question is saved. Falkon answers it as soon as a repository has been read."
                  : "You can choose a question while you wait. Asking works as soon as a repository has been read."}
          </p>
          {failed && (
            <Button asChild>
              <Link href={`/${product.id}/status`}>
                Open Index health <ArrowRight />
              </Link>
            </Button>
          )}
        </header>
        <ul
          aria-label="Progress by repository"
          tabIndex={rows.length > 6 ? 0 : undefined}
          className="-mx-2 grid max-h-72 gap-3 overflow-y-auto px-2 py-1"
        >
          {rows.map(({ repo, state }) => (
            <li key={repo.id} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 text-sm">
              <span className={cn("truncate", state.label === "Waiting" && "text-muted-foreground")} title={repo.id}>
                {repo.name}
              </span>
              <span className={cn("inline-flex items-center gap-1.5 text-[0.8125rem]", TONE[state.tone])}>
                {state.label === "Read" && <Check className="size-3.5" aria-hidden="true" />}
                {state.label}
              </span>
              <span className="col-span-2 h-1 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
                {state.label === "Reading" && <span className="block h-full w-1/3 animate-reading rounded-full bg-primary" />}
                {state.label === "Read" && <span className="block h-full animate-in rounded-full bg-primary duration-500 fade-in-0" />}
              </span>
            </li>
          ))}
        </ul>
        {!failed && (
          <section className="grid gap-2">
            <div className="flex min-h-8 items-center justify-between gap-4">
              <h2 id="first-question" className="text-[0.8125rem] text-muted-foreground">
                Your question
              </h2>
              {chosen && (
                <Button variant="ghost" size="sm" className="-mr-3" onClick={() => onChoose("")}>
                  Remove my question
                </Button>
              )}
            </div>
            <RadioGroup aria-labelledby="first-question" value={chosen} onValueChange={onChoose} className="-mx-3 gap-0">
              {options.map((text) => (
                <label
                  key={text}
                  className={cn(
                    "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-[0.9375rem] transition-colors duration-200 hover:bg-accent/50",
                    chosen === text && "bg-primary/10 hover:bg-primary/10",
                  )}
                >
                  <RadioGroupItem value={text} className="size-5 data-[state=checked]:border-primary" />
                  <span className="min-w-0 text-pretty [overflow-wrap:anywhere]">{text}</span>
                </label>
              ))}
            </RadioGroup>
            <form
              className="mt-2 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!own.trim()) return;
                onChoose(own);
                setOwn("");
              }}
            >
              <Input
                value={own}
                maxLength={4000}
                onChange={(event) => setOwn(event.target.value)}
                aria-label="Write your own question"
                placeholder="Or write your own"
              />
              <Button type="submit" variant="outline" className="h-11" disabled={!own.trim()}>
                Use this
              </Button>
            </form>
          </section>
        )}
      </div>
    </div>
  );
}
