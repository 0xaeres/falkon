import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

const row =
  "group flex min-h-12 w-full items-center gap-4 rounded-xl px-4 py-2.5 text-left text-[0.9375rem] transition-colors duration-200 hover:bg-accent/60";

export function QuestionRows({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="px-4 pb-2 text-[0.8125rem] text-muted-foreground">{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}

/** One question to ask, or with `href` one that was asked, and when. */
export function QuestionRow({ text, note, href, onAsk }: { text: string; note?: string; href?: string; onAsk?: () => void }) {
  const inside = (
    <>
      <span className="min-w-0 flex-1 text-pretty [overflow-wrap:anywhere] line-clamp-2">{text}</span>
      {note && <span className="shrink-0 text-[0.8125rem] text-faint">{note}</span>}
      <ArrowRight
        className="size-4 shrink-0 text-faint transition-[translate,color] duration-300 ease-(--ease-out) group-hover:translate-x-1 group-hover:text-primary"
        aria-hidden="true"
      />
    </>
  );
  return (
    <li>
      {href ? (
        <Link href={href} className={row}>
          {inside}
        </Link>
      ) : (
        <button type="button" className={row} onClick={onAsk}>
          {inside}
        </button>
      )}
    </li>
  );
}
