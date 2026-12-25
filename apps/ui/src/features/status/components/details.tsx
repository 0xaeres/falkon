import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { Product, Repository, Status } from "@falkon/contracts";
import { ProviderLogo } from "@/components/ui/brand";
import { Progress } from "@/components/ui/progress";
import { usageLine } from "../agent-tools";
import { REPOSITORY_GAPS, repoState } from "../repo-state";

const KNOWLEDGE: Record<NonNullable<Status["knowledge"]>["state"], string> = {
  off: "Off",
  "no-model": "No model",
  pending: "Waiting for first scan",
  scanning: "Scanning",
  ready: "Ready",
  "budget-exhausted": "Stopped at token limit",
  failed: "Last scan failed",
};

function Fact({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.8125rem] text-muted-foreground">{label}</dt>
      <dd className="text-[0.9375rem] font-medium [overflow-wrap:anywhere]">{children}</dd>
      {note && <dd className="text-[0.8125rem] text-muted-foreground [overflow-wrap:anywhere]">{note}</dd>}
    </div>
  );
}

/** For whoever runs Falkon: the engine's own facts, today's model usage and what was read, closed until asked for. */
export function Details({ product, repositories, status, age }: { product: Product; repositories: Repository[]; status: Status; age: string }) {
  const building = status.build === "building";
  const states = repositories.map((repo) => repoState(repo, status).label);
  const indexed = states.filter((label) => label === "Indexed").length;
  const failed = states.filter((label) => label === "Failed").length;
  const usage = status.usage;
  const reported = status.gaps.filter((gap) => gap.title in REPOSITORY_GAPS);
  return (
    <details className="group border-y">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-lg py-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block text-[0.9375rem] font-medium">Details</span>
          <span className="block text-[0.8125rem] text-muted-foreground">
            Sync, build, knowledge base{usage ? ", model usage" : ""} and revisions.
          </span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-300 group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
      </summary>
      <div className="grid gap-8 pt-3 pb-6">
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          <Fact label="Engine status">{status.verdict}</Fact>
          <Fact label="Last indexed" note={building ? "Next index building" : "Latest published index"}>
            {age}
          </Fact>
          <Fact label="Repositories" note={failed ? `${failed} failed` : `${product.repositories.length} in this Product`}>
            {indexed} of {product.repositories.length} indexed
          </Fact>
          <Fact
            label="Code host"
            note={product.provider === "git" ? "Git remotes" : product.provider === "github" ? "GitHub" : "GitHub Enterprise"}
          >
            <span className="inline-flex max-w-full items-center gap-2">
              <ProviderLogo provider={product.provider} size={16} />
              <span className="min-w-0">{product.host}</span>
            </span>
          </Fact>
          <Fact
            label="Sync"
            note={status.nextGeneration ? "Next index building" : status.sync === "pinned" ? "Revisions pinned" : "Following branch heads"}
          >
            {status.sync === "failed" ? "Failed" : status.sync === "pinned" ? "Pinned" : "Current"}
          </Fact>
          <Fact label="Build" note={building ? `${Math.round(status.progress)}% complete` : undefined}>
            {building ? "Building" : status.build === "failed" ? "Failed" : "Idle"}
          </Fact>
          <Fact label="Knowledge base" note={status.knowledge?.detail}>
            {status.knowledge ? KNOWLEDGE[status.knowledge.state] : "Not reported"}
          </Fact>
        </dl>
        {reported.length > 0 && (
          <section className="grid gap-1">
            <h2 className="text-[0.8125rem] text-muted-foreground">Reported by the engine</h2>
            <ul className="divide-y">
              {reported.map((gap) => (
                <li key={`${gap.title}:${gap.detail}`} className="flex gap-4 py-2 text-[0.8125rem]">
                  <span className="min-w-6 tabular-nums">{gap.count}</span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {gap.title}: <span className="text-muted-foreground">{gap.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {usage && (
          <section className="grid gap-2">
            <h2 className="text-[0.8125rem] text-muted-foreground">Model usage today</h2>
            <p className="text-[0.9375rem]">{usageLine(usage)}</p>
            <Progress
              value={Math.min(100, ((usage.inputTokens + usage.outputTokens) / usage.dailyTokens) * 100)}
              aria-label="Share of the daily token cap used"
              className="h-1.5"
            />
          </section>
        )}
        <section className="grid gap-1">
          <h2 className="text-[0.8125rem] text-muted-foreground">Revisions read, at the head of each branch</h2>
          <ul className="divide-y">
            {repositories.map((repo) => (
              <li key={repo.id} className="flex flex-wrap items-baseline gap-x-4 py-2 text-[0.8125rem]">
                <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
                  {repo.name}
                  <span className="block text-muted-foreground">
                    {repo.organization}, branch {repo.branch}
                  </span>
                </span>
                <span className="text-muted-foreground">{repo.language || "Language unknown"}</span>
                <span className="w-20 text-right font-mono text-muted-foreground">{repo.revision || "Not read"}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </details>
  );
}
