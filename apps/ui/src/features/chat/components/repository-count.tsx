import Link from "next/link";
import { ChevronDown, FolderGit2 } from "lucide-react";
import type { Product, Status } from "@falkon/contracts";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { StateDot } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { readable, readState } from "../lib/reading";

/** What an answer can draw on: a count that opens the list of repositories and their state. Compact: only the number on a phone. */
export function RepositoryCount({ product, status, compact = false }: { product: Product; status: Status; compact?: boolean }) {
  const [read, total] = [readable(product), product.repositories.length];
  const noun = total === 1 ? "repository" : "repositories";
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          "group relative -ml-2 flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 text-[0.8125rem] text-muted-foreground transition-colors after:absolute after:-inset-1.5 hover:text-foreground data-[state=open]:text-foreground",
          compact && "max-md:mx-0 max-md:gap-1 max-md:px-1",
        )}
      >
        {compact && (
          <span className="flex items-center gap-1 tabular-nums md:hidden" aria-hidden="true">
            <FolderGit2 className="size-4" />
            {read}
          </span>
        )}
        <span className={cn("truncate", compact && "max-md:sr-only")}>
          Reads {read < total ? `${read} of ${total}` : total} {noun}
        </span>
        <ChevronDown
          className={cn("size-3.5 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-180", compact && "max-md:hidden")}
          aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} collisionPadding={12} aria-label="Repositories Falkon reads" className="grid gap-3 p-2">
        <p className="px-2 pt-2 text-[0.8125rem] text-muted-foreground">Answers about {product.name} come from these.</p>
        <ul tabIndex={0} aria-label="Repositories" className="max-h-64 overflow-y-auto">
          {product.repositories.map((repo) => {
            const state = readState(repo, status);
            return (
              <li key={repo.id} className="flex min-h-9 items-center gap-3 px-2 text-sm">
                <span className="min-w-0 flex-1 truncate" title={repo.id}>
                  {repo.name}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                  <StateDot tone={state.tone} />
                  {state.label}
                </span>
              </li>
            );
          })}
        </ul>
        <Link href={`/${product.id}/status`} className="rounded-md px-2 py-2 text-[0.8125rem] text-info hover:underline">
          Open Index health
        </Link>
      </PopoverContent>
    </Popover>
  );
}
