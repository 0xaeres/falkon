import type { Ref } from "react";
import { cn } from "@/lib/utils";

const AT = {
  /** Behind the question box of Ask's first screen. */
  home: "translate-y-[var(--home-line)]",
  /** At the foot of the page while there is something to read. */
  foot: "translate-y-full opacity-50",
};
export type HorizonAt = keyof typeof AT;

/**
 * The lit horizon behind Ask. Its parent is `isolate`, `overflow-hidden` and `[container-type:size]`, and sets `--home-line`.
 * It moves by transform and opacity only. `ref` is the layer a scrolling first screen moves along with itself.
 */
export function Horizon({ at, ref }: { at: HorizonAt; ref?: Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
      <div className={cn("size-full transition-[translate,opacity] duration-1000 ease-(--ease-out)", AT[at])}>
        <div className="horizon-sky absolute bottom-full left-1/2 h-[78cqh] w-[max(130cqw,900px)] -translate-x-1/2" />
        <div className="horizon-line absolute top-0 left-1/2 h-px w-[min(120cqw,1500px)] -translate-x-1/2" />
        <div className="horizon-land absolute top-px left-1/2 h-[50cqh] w-[max(130cqw,900px)] -translate-x-1/2" />
      </div>
    </div>
  );
}
