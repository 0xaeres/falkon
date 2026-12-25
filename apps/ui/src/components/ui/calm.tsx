import type { ReactNode } from "react";
import { Mark } from "./brand";

/** The one layout of sign-in, not found and the error page: the mark, a heading, one sentence, the next step. */
export function CalmPage({ title, sentence, children }: { title: string; sentence: ReactNode; children: ReactNode }) {
  return (
    <main id="main" className="mx-auto flex min-h-dvh w-full max-w-[26rem] flex-col justify-center gap-6 px-6 py-12">
      <div className="grid justify-items-start gap-3">
        <Mark size={36} />
        <h1 className="display mt-3 text-2xl leading-tight">{title}</h1>
        <p className="text-base leading-7 text-muted-foreground">{sentence}</p>
      </div>
      {children}
    </main>
  );
}
