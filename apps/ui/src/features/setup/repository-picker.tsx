"use client";
import { useState } from "react";
import { Search, X } from "lucide-react";
import type { Repository } from "@falkon/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BranchSelect } from "./components/branch-select";
import { limitMessage, REPOSITORY_LIMIT, type Listed } from "./lib/setup";

export const countLine = (
  repositories: Repository[],
  privateShown: number | null,
) =>
  `${repositories.length} ${repositories.length === 1 ? "repository" : "repositories"} visible to this token${privateShown === null ? "" : ` · ${privateShown} private`}`;
export const privateOnly = <T extends Repository>(repositories: T[], only: boolean) =>
  only ? repositories.filter((repo) => repo.private) : repositories;

// An organization name cannot contain a space, so this value never collides with one.
const ALL = " all";

export default function RepositoryPicker({
  connectionId,
  repositories,
  selected,
  onChange,
}: {
  connectionId: string;
  repositories: Listed[];
  selected: Record<string, string>;
  onChange: (value: Record<string, string>) => void;
}) {
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState(false);
  const [organization, setOrganization] = useState(ALL);
  const organizations = [
    ...new Set(repositories.map((repo) => repo.organization)),
  ];
  const visible = privateOnly(repositories, only).filter(
    (repo) =>
      (organization === ALL || repo.organization === organization) &&
      repo.name.toLowerCase().includes(query.toLowerCase()),
  );
  const chosen = repositories.filter((repo) => selected[repo.id]);
  const live = repositories.filter((repo) => !repo.gone);
  const shown = visible.filter((repo) => !repo.gone);
  const allVisible =
    shown.length > 0 && shown.every((repo) => selected[repo.id]);
  const someVisible = shown.some((repo) => selected[repo.id]);
  const room = REPOSITORY_LIMIT - Object.keys(selected).length;
  // Said only after someone tried to go past the limit, and only while still at it.
  const [refused, setRefused] = useState(false);
  function toggle(repo: Repository, on: boolean) {
    if (on && room <= 0) return setRefused(true);
    setRefused(false);
    const next = { ...selected };
    if (on) next[repo.id] = repo.branch;
    else delete next[repo.id];
    onChange(next);
  }
  function selectAll() {
    const next = { ...selected };
    if (allVisible) shown.forEach((repo) => delete next[repo.id]);
    else {
      const more = shown.filter((repo) => !selected[repo.id]);
      more
        .slice(0, Math.max(0, room))
        .forEach((repo) => (next[repo.id] = repo.branch));
      setRefused(more.length > room);
    }
    onChange(next);
  }
  if (!repositories.length)
    return (
      <div className="grid gap-2 rounded-xl border p-5 text-[0.9375rem]">
        <p className="font-medium">This token can’t see any repositories.</p>
        <p className="leading-6 text-muted-foreground">
          A fine-grained token sees only the repositories chosen when it was
          created, and an organization may need to approve it first. Change the
          token in your code host, or create a new one, then use it here.
        </p>
        <p className="text-[0.8125rem] text-muted-foreground">
          {countLine(live, null)}
        </p>
      </div>
    );
  return (
    <div className="grid gap-3">
      <p className="text-[0.8125rem] text-muted-foreground" role="status">
        {countLine(live, only ? shown.length : null)} ·{" "}
        <span className="font-medium text-foreground">
          {chosen.length} chosen
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        {organizations.length > 1 && (
          <Select value={organization} onValueChange={setOrganization}>
            <SelectTrigger aria-label="Organization" className="w-full sm:w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="start">
              <SelectGroup>
                <SelectItem value={ALL}>All organizations</SelectItem>
                {organizations.map((org) => (
                  <SelectItem key={org} value={org}>
                    {org}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}
        <InputGroup className="min-w-0 flex-1">
          <InputGroupInput
            aria-label="Search repositories"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            // Enter moves to the next step everywhere else; in a search box it must not.
            onKeyDown={(event) =>
              event.key === "Enter" && event.preventDefault()
            }
            placeholder={`Search ${live.length} ${live.length === 1 ? "repository" : "repositories"}`}
          />
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          {query && (
            <InputGroupAddon align="inline-end">
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Clear search"
                onClick={() => setQuery("")}
              >
                <X />
              </Button>
            </InputGroupAddon>
          )}
        </InputGroup>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Label className="flex items-center gap-3 text-[0.8125rem] font-normal text-muted-foreground">
          <Checkbox
            className="size-5"
            aria-label="Select all shown repositories"
            checked={
              allVisible ? true : someVisible ? "indeterminate" : false
            }
            onCheckedChange={selectAll}
            disabled={!shown.length}
          />
          Select all shown
        </Label>
        <div className="flex items-center gap-2">
          <Switch
            id="private-only"
            aria-label="Private only"
            checked={only}
            onCheckedChange={setOnly}
          />
          <Label
            htmlFor="private-only"
            className="text-[0.8125rem] font-normal text-muted-foreground"
          >
            Private only
          </Label>
        </div>
      </div>
      {refused && room <= 0 && (
        <p role="alert" className="text-[0.8125rem] leading-5 text-warning">
          {limitMessage}
        </p>
      )}
      <ul
        aria-label="Repositories"
        className="-mx-3 max-h-[min(24rem,50dvh)] divide-y overflow-y-auto px-3"
      >
        {visible.map((repo) => {
          const on = !!selected[repo.id];
          return (
            <li
              key={repo.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3"
            >
              <Checkbox
                id={`repository-${repo.id}`}
                className="size-5"
                checked={on}
                onCheckedChange={(value) => toggle(repo, value === true)}
              />
              <label
                htmlFor={`repository-${repo.id}`}
                className={cn(
                  "grid min-w-0 flex-1 cursor-pointer",
                  !on && "text-muted-foreground",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="truncate text-[0.9375rem] font-medium"
                    title={repo.id}
                  >
                    {repo.name}
                  </span>
                  {repo.private !== undefined && (
                    <Badge variant="muted" className="py-0 text-[0.6875rem]">
                      {repo.private ? "Private" : "Public"}
                    </Badge>
                  )}
                </span>
                {repo.gone ? (
                  <span className="text-[0.8125rem] text-warning">
                    {organizations.length > 1 && `${repo.organization} · `}
                    No longer visible to this token
                  </span>
                ) : (
                <span className="truncate text-[0.8125rem] text-muted-foreground">
                  {[
                    organizations.length > 1 && repo.organization,
                    repo.language,
                    `Updated ${relativeTime(repo.updated)}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                )}
              </label>
              {on && !repo.gone && (
                <div className="max-sm:w-full max-sm:pl-9">
                  <BranchSelect
                    connectionId={connectionId}
                    repo={repo}
                    value={selected[repo.id]}
                    onChange={(branch) =>
                      onChange({ ...selected, [repo.id]: branch })
                    }
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!visible.length && (
        <p className="text-[0.8125rem] text-muted-foreground">
          {query
            ? `No repository matches “${query}”. Try another name, or clear the search.`
            : "No repository here. Turn off “Private only” or choose another organization."}
        </p>
      )}
      {chosen.length > 0 && (
        <details className="text-[0.8125rem]">
          <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring">
            See what you chose
          </summary>
          <ul aria-label="Chosen repositories" className="mt-2 grid gap-1">
            {chosen.map((repo) => (
              <li key={repo.id} className="flex items-center gap-3">
                <span className="min-w-0 flex-1 truncate" title={repo.id}>
                  {repo.organization}/{repo.name}
                </span>
                <span className="max-w-[40%] truncate text-muted-foreground">
                  {selected[repo.id]}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${repo.name}`}
                  onClick={() => toggle(repo, false)}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
