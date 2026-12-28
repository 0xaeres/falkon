import { Check } from "lucide-react";
import { Mark } from "@/components/ui/brand";
import { cn } from "@/lib/utils";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What Falkon is doing, only as far as the stream has said. */
export function Progress({
  repositories,
  searching,
  files,
  writing,
  reconnecting,
}: {
  repositories: number;
  searching: boolean;
  files: number;
  writing: boolean;
  reconnecting: boolean;
}) {
  const steps = reconnecting
    ? ["The connection dropped. Picking the answer up again"]
    : [
        searching ? `Searching ${count(repositories, "repository", "repositories")}` : "Reading your question",
        ...(files ? [`Reading ${count(files, "file", "files")}`] : []),
        ...(writing ? ["Writing the answer"] : []),
      ];
  return (
    <div className="flex gap-4">
      <Mark size={28} loading />
      <ol className="grid gap-1 text-[0.9375rem]">
        {steps.map((step, index) => {
          const done = index < steps.length - 1;
          return (
            <li
              key={index}
              className={cn(
                "flex animate-in items-center gap-2.5 leading-7 duration-300 fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none",
                done && "text-muted-foreground",
              )}
            >
              {step}
              {done && <Check className="size-4 text-success" aria-label="done" />}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
