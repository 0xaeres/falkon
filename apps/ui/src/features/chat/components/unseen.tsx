import type { ReactNode } from "react";
import { CircleDashed } from "lucide-react";

/** The opposite of proof: dashed and unlit. Used wherever Falkon has to say it does not know. */
export function Unseen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex max-w-[68ch] gap-4 rounded-xl border border-dashed border-input p-5 max-sm:p-4">
      <CircleDashed className="mt-0.5 size-5 shrink-0 text-info" aria-hidden="true" />
      <div className="grid min-w-0 gap-1">
        <h3 className="text-[0.9375rem] font-medium">{title}</h3>
        <div className="grid gap-2 text-[0.9375rem] leading-6 text-muted-foreground [overflow-wrap:break-word]">{children}</div>
      </div>
    </section>
  );
}
