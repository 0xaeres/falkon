import { cn } from "@/lib/utils";

/** A source's number: beside the words it proves, and on the source itself. */
export function CiteNumber({ id, active }: { id: number; active?: boolean }) {
  return (
    <span
      className={cn(
        "inline-grid h-5 min-w-5 place-items-center rounded-md border px-1 font-mono text-xs leading-none font-medium tabular-nums transition-colors duration-200",
        active ? "border-primary bg-primary text-primary-foreground" : "border-primary/45 text-primary",
      )}
    >
      {id}
    </span>
  );
}
