"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowUpRight, CaseSensitive, Regex, Search } from "lucide-react";
import type { SearchResponse } from "@falkon/contracts";
import { draft } from "@/components/layout/draft";
import { useWorkspace } from "@/components/layout/workspace-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Notice } from "@/components/ui/primitives";
import { api, ApiError, keys } from "@/lib/api/client";
import { afterTyping, examples, likelyCause, searchFailure, searchWords } from "./query";

function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  // Sorted, clamped to the text and to the end of the previous mark, so no character is shown twice.
  const marks: ReactNode[] = [];
  let at = 0;
  for (const [from, to] of [...ranges].sort((x, y) => x[0] - y[0])) {
    const start = Math.max(from, at, 0);
    const end = Math.min(to, text.length);
    if (end <= start) continue;
    marks.push(
      <Fragment key={start}>
        {text.slice(at, start)}
        <mark>{text.slice(start, end)}</mark>
      </Fragment>,
    );
    at = end;
  }
  return (
    <>
      {marks}
      {text.slice(at)}
    </>
  );
}

export function SearchResults({ result }: { result: SearchResponse }) {
  const { fileCount, matchCount, isSearchExhaustive, durationMs } = result;
  return (
    <>
      <p className="text-[0.8125rem] text-muted-foreground" role="status">
        {matchCount === 0
          ? "No matches"
          : `${matchCount}${isSearchExhaustive ? "" : "+"} matches in ${fileCount} ${fileCount === 1 ? "file" : "files"}`}{" "}
        · {durationMs} ms
        {!isSearchExhaustive && `. Not everything was searched${matchCount === 0 ? "" : " or shown"}: add a word or a filter to narrow the search.`}
      </p>
      {result.files.map((file) => (
        <section className="grid min-w-0 gap-2" key={`${file.repo}\0${file.path}`}>
          <h2 className="min-w-0 text-[0.8125rem] leading-5 [overflow-wrap:anywhere]">
            <span className="block text-muted-foreground">{file.repo}</span>
            <span className="font-mono font-medium">{file.path}</span>{" "}
            {file.branches.map((branch) => (
              <Badge key={branch} variant="muted" className="max-w-full font-mono whitespace-normal">
                {branch}
              </Badge>
            ))}
          </h2>
          <div tabIndex={0} role="region" aria-label={`Matches in ${file.path}`} className="search-hit overflow-x-auto rounded-xl border bg-code py-2 font-mono text-[0.8125rem] leading-6 -outline-offset-2">
            {/* One width for every line, so the light reaches as far as the longest. */}
            <div className="w-max min-w-full">
              {file.matches.map((match, i) => (
                <div className={match.fileNameMatch ? "search-line flex pr-4 whitespace-pre text-muted-foreground" : "search-line flex bg-primary/10 pr-4 whitespace-pre"} key={i}>
                  <span className="w-13 shrink-0 pr-4 text-right text-primary tabular-nums select-none">
                    {match.fileNameMatch ? "" : match.lineNumber}
                  </span>
                  <span>
                    {match.fileNameMatch ? "(file name match)" : <Highlighted text={match.text} ranges={match.ranges} />}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      ))}
    </>
  );
}

/** What to try when nothing matched, starting with whatever narrowed the search. */
export function NoResults({ query, flags, onSearch }: { query: string; flags: string[]; onSearch: (query: string, flags: string[]) => void }) {
  const cause = likelyCause(query);
  return (
    <div className="grid justify-items-start gap-3">
      <p className="max-w-[60ch] text-[0.9375rem] leading-6 text-muted-foreground">
        Check the spelling, or try one shorter word. When you type several words, they all have to be in the same file.
      </p>
      {cause?.rest && (
        <Button variant="outline" className="h-auto min-h-10 max-w-full py-2 text-left whitespace-normal [overflow-wrap:anywhere]" onClick={() => onSearch(cause.rest, flags)}>
          Search without {cause.filter}
        </Button>
      )}
      {flags.includes("case") && (
        <Button variant="outline" onClick={() => onSearch(query, flags.filter((flag) => flag !== "case"))}>
          Search without Match case
        </Button>
      )}
    </div>
  );
}

type Outcome = { query: string; flags: string[] } & ({ result: SearchResponse } | { error: string; bad: boolean });

export function SearchView() {
  const { product } = useWorkspace();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [flags, setFlags] = useState<string[]>([]);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const result = outcome && "result" in outcome ? outcome.result : null;
  const failure = outcome && "error" in outcome ? outcome : null;
  const bad = failure?.bad ? failure : null;
  const count = product.repositories.length;
  const words = outcome ? searchWords(outcome.query) : "";

  async function run(query: string, on: string[]) {
    if (running.current) return;
    running.current = true;
    // The button that asked may be about to leave the page.
    input.current?.focus();
    setQ(query);
    setFlags(on);
    setBusy(true);
    // A failure is about the search before this one.
    setOutcome(afterTyping);
    try {
      const found = await api.search(
        keys.search(product.id, new URLSearchParams({ q: query, regex: on.includes("regex") ? "1" : "0", case: on.includes("case") ? "1" : "0" })),
      );
      setOutcome({ query, flags: on, result: found });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Search failed. Try again.";
      setOutcome({ query, flags: on, ...searchFailure(e instanceof ApiError ? e.status : undefined, message, query, on.includes("regex")) });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (q.trim()) void run(q, flags);
  }

  return (
    <div className="mx-auto grid w-full max-w-[45rem] grid-cols-[minmax(0,1fr)] content-start gap-6 px-4 pt-8 pb-24 md:px-6 md:pt-16">
      <header className="grid gap-2">
        <h1 className="display text-2xl leading-tight md:text-[2rem]">Search</h1>
        <p className="max-w-[60ch] text-base leading-7 text-muted-foreground [overflow-wrap:anywhere]">
          Find exact words in the code of {product.name}: {count} {count === 1 ? "repository" : "repositories"}, as Falkon last read{" "}
          {count === 1 ? "it" : "them"}.
        </p>
      </header>
      <form className="grid gap-3" onSubmit={submit}>
        <div className="flex gap-2">
          <InputGroup className="h-11 min-w-0 flex-1">
            <InputGroupInput
              ref={input}
              type="text"
              aria-label="Search query"
              aria-invalid={bad ? true : undefined}
              aria-describedby={bad ? "search-problem" : undefined}
              value={q}
              maxLength={2000}
              onChange={(e) => {
                setQ(e.target.value);
                setOutcome(afterTyping);
              }}
              placeholder="A word, a name, a line of code"
              className="font-mono"
              autoFocus
            />
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
          </InputGroup>
          <Button type="submit" className="h-11" disabled={!q.trim() || busy} aria-busy={busy || undefined}>
            {busy && <Spinner data-icon="inline-start" />}
            Search
          </Button>
        </div>
        {bad && (
          <p id="search-problem" role="alert" className="text-[0.8125rem] leading-5 text-destructive">
            {bad.error}
          </p>
        )}
        <ToggleGroup type="multiple" variant="outline" value={flags} onValueChange={setFlags}>
          <ToggleGroupItem value="regex" aria-label="Regex" title="Read the search as a regular expression" className="h-10 px-3">
            <Regex />
            Regex
          </ToggleGroupItem>
          <ToggleGroupItem value="case" aria-label="Match case" title="Capital and small letters must match" className="h-10 px-3">
            <CaseSensitive />
            Match case
          </ToggleGroupItem>
        </ToggleGroup>
      </form>
      {failure && !failure.bad && <Notice tone="err">{failure.error}</Notice>}
      {busy && !result ? (
        <div role="status" aria-label="Searching" className="grid gap-6">
          {[0, 1].map((file) => (
            <div key={file} className="grid gap-2">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3.5 w-64 max-w-full" />
              <Skeleton className="h-24 w-full rounded-xl" />
            </div>
          ))}
        </div>
      ) : result && outcome ? (
        <>
          {words && (
            <Button asChild variant="ghost" size="sm" className="-mb-3 -ml-3 h-auto min-h-8 max-w-full justify-self-start py-1">
              <Link
                href={`/${product.id}/chat`}
                onClick={(event) => {
                  event.preventDefault();
                  draft.put(product.id, words);
                  router.push(`/${product.id}/chat`);
                }}
              >
                Ask about this
                <ArrowUpRight />
              </Link>
            </Button>
          )}
          <SearchResults result={result} />
          {result.matchCount === 0 && <NoResults query={outcome.query} flags={outcome.flags} onSearch={(query, on) => void run(query, on)} />}
        </>
      ) : (
        !failure && (
          <section aria-labelledby="examples" className="grid gap-1">
            <h2 id="examples" className="text-[0.8125rem] text-muted-foreground">
              Try one of these
            </h2>
            <ul className="divide-y">
              {examples(product.repositories).map((example) => (
                <li key={example.query}>
                  <button
                    type="button"
                    onClick={() => void run(example.query, flags)}
                    className="grid w-full gap-0.5 rounded-lg py-3 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
                  >
                    <span className="font-mono text-[0.9375rem] [overflow-wrap:anywhere]">{example.query}</span>
                    <span className="text-[0.8125rem] leading-5 text-muted-foreground">{example.why}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      )}
    </div>
  );
}
