import Link from "next/link";
import { ArrowUpRight, Check, GitBranch } from "lucide-react";
import type { Product, Repository, Status } from "@falkon/contracts";
import { useWorkspace } from "@/components/layout/workspace-shell";
import { Button } from "@/components/ui/button";
import { StateDot } from "@/components/ui/primitives";
import { readState } from "@/features/chat/lib/reading";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { repoState } from "../repo-state";

const TONE = { green: "text-muted-foreground", red: "text-destructive", blue: "text-foreground", "": "text-muted-foreground" };

/** The repositories as calm rows. While indexing, each row moves the way it does on the Reading page. */
export function RepositoryList({ product, repositories, status, now }: { product: Product; repositories: Repository[]; status: Status; now: number }) {
  const { tester } = useWorkspace();
  const building = status.build === "building";
  return (
    <section aria-labelledby="repositories" className="grid gap-1">
      <div className="flex min-h-8 items-center justify-between gap-4">
        <h2 id="repositories" className="text-[0.8125rem] text-muted-foreground">
          Repositories Falkon reads
        </h2>
        {!tester && (
          <Button asChild variant="ghost" size="sm" className="-mr-3">
            <Link href={`/${product.id}/settings`}>
              Manage
              <ArrowUpRight />
            </Link>
          </Button>
        )}
      </div>
      <ul className="divide-y">
        {repositories.map((repo) => {
          // Before the first index a repository without a state is one Falkon is on, unless the build already failed.
          const { label, tone } = status.build === "failed" ? repoState(repo, status) : readState(repo, status);
          return (
            <li key={repo.id} title={repo.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 py-4">
              <div className="min-w-0 flex-1 basis-52 [overflow-wrap:anywhere]">
                <div className="text-[0.9375rem] font-medium">{repo.name}</div>
                <div className="text-[0.8125rem] text-muted-foreground">
                  {repo.organization}
                  <span aria-hidden="true"> · </span>
                  updated {relativeTime(repo.updated, now)}
                </div>
              </div>
              <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 text-[0.8125rem] text-muted-foreground sm:max-w-52">
                <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="sr-only">Branch </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{repo.branch}</span>
              </span>
              <span className={cn("inline-flex w-28 shrink-0 items-center gap-1.5 text-[0.8125rem] sm:justify-end", TONE[tone])}>
                {label === "Read" ? <Check className="size-3.5 text-success" aria-hidden="true" /> : <StateDot tone={tone} />}
                {label}
              </span>
              {building && (
                <span className="h-1 w-full overflow-hidden rounded-full bg-secondary" aria-hidden="true">
                  {label === "Reading" && <span className="block h-full w-1/3 animate-reading rounded-full bg-primary" />}
                  {label === "Read" && <span className="block h-full rounded-full bg-primary" />}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
