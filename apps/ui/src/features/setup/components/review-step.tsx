import type { ReactNode } from "react";
import { GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Chosen } from "../lib/setup";

function Row({ label, change, onChange, children }: { label: string; change?: string; onChange?: () => void; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-start gap-x-4 gap-y-1 py-3 sm:grid-cols-[7rem_1fr_auto]">
      <dt className="col-span-2 text-[0.8125rem] leading-8 text-muted-foreground sm:col-span-1">{label}</dt>
      <dd className="min-w-0 leading-8 [overflow-wrap:anywhere]">{children}</dd>
      {change && (
        <dd>
          <Button type="button" variant="ghost" size="sm" onClick={onChange} aria-label={`Change ${change}`}>
            Change
          </Button>
        </dd>
      )}
    </div>
  );
}

export function ReviewStep({
  edit,
  host,
  name,
  id,
  chosen,
  missing,
  onStep,
}: {
  edit: boolean;
  host: string;
  name: string;
  id: string;
  chosen: Chosen[];
  /** Chosen ids the code host's list no longer has. */
  missing: Set<string>;
  onStep: (step: number) => void;
}) {
  return (
    <>
      <dl className="divide-y border-y text-[0.9375rem]">
        <Row label="Code host" change={edit ? undefined : "code host"} onChange={() => onStep(0)}>
          {host}
        </Row>
        <Row label="Product" change={edit ? undefined : "name"} onChange={() => onStep(1)}>
          {name} <code className="text-[0.8125rem] text-muted-foreground">{id}</code>
        </Row>
        <Row label="Repositories" change="repositories" onChange={() => onStep(2)}>
          <ul>
            {chosen.map((repo) => (
              <li key={repo.id} className="flex flex-wrap items-center gap-x-3">
                <span className="min-w-0">{`${repo.organization}/${repo.name}`}</span>
                <span className="inline-flex min-w-0 items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                  <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="sr-only">branch</span>
                  {repo.branch}
                </span>
                {missing.has(repo.id) && <span className="text-[0.8125rem] text-warning">No longer visible to this token</span>}
              </li>
            ))}
          </ul>
        </Row>
      </dl>
      {missing.size > 0 && (
        <p role="alert" className="text-[0.8125rem] leading-5 text-warning">
          Nothing has been saved. Go back to the repositories and untick what this token can no longer see, or use a token that can see it.
        </p>
      )}
      <p className="text-[0.8125rem] leading-5 text-muted-foreground">
        <strong className="font-medium text-foreground">What happens next.</strong>{" "}
        {edit
          ? "Falkon reads the chosen repositories again. You can keep asking about what it has already read."
          : "You’ll see each repository as it is read, and can choose your first question while you wait. Large repositories take longer. Nothing in your code host changes."}
      </p>
    </>
  );
}
