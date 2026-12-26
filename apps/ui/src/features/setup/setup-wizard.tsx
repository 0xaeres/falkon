"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { ArrowRight } from "lucide-react";
import type { Product } from "@falkon/contracts";
import { Horizon } from "@/components/layout/horizon";
import { showDone } from "@/components/layout/shell/messages";
import { Logo } from "@/components/ui/brand";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ErrorState, LoadingMark } from "@/components/ui/primitives";
import { ApiError, api, keys } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { RepositoryPickerSkeleton } from "./components/repository-picker-skeleton";
import { ConnectStep } from "./components/connect-step";
import { FieldError } from "./components/field-error";
import { NameStep } from "./components/name-step";
import { ReviewStep } from "./components/review-step";
import { WizardProgress } from "./components/wizard-progress";
import { createSetup, idTaken, listRepositories, takenMessage, tokenTooLong } from "./lib/setup";
import { slug } from "./lib/wizard-content";
const RepositoryPicker = dynamic(() => import("./repository-picker"), {
  loading: () => <RepositoryPickerSkeleton />,
});

export function SetupWizard() {
  const editId = useSearchParams().get("edit");
  const {
    data: edit,
    error,
    mutate,
  } = useSWR(editId ? keys.product(editId) : null, api.product);
  if (error) return <ErrorState error={error} retry={() => void mutate()} />;
  if (editId && !edit) return <LoadingMark label="Loading Product setup" />;
  return <Wizard key={editId ?? "new"} edit={edit} />;
}

function Wizard({ edit }: { edit?: Product }) {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const { data: products, error: productsError } = useSWR(keys.products, api.products);
  const [setup] = useState(() =>
    createSetup(edit, {
      connect: api.connect,
      create: api.setup,
      edit: api.edit,
      saved: (id) => Promise.all([mutate(keys.products), edit && mutate(keys.product(id))]),
      open: ({ href, message }) => {
        if (message) showDone(message);
        router.push(href);
      },
    }),
  );
  const state = useSyncExternalStore(setup.subscribe, setup.get, setup.get);
  const { step, connection, replacing, chosen, busy, failure, name } = state;
  const {
    data: catalog,
    error: repoError,
    mutate: reloadRepos,
  } = useSWR(connection ? keys.repositories(connection.id) : null, api.repositories);

  // Next keeps a page it has left, hidden, with its state: whatever way out was taken, nothing of it stays.
  const leave = useEffectEvent(() => setup.reset(edit));
  useLayoutEffect(() => {
    leave(); // shown again: an edit starts from the Product as it is now
    return () => leave();
  }, []);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);
  useEffect(() => {
    if (step !== previousStep.current) heading.current?.focus();
    previousStep.current = step;
  }, [step]);
  useEffect(() => {
    if (!failure) return;
    const of = { token: "token", host: "server-url", name: "product-name", repositories: "setup-error", form: "setup-error" }[failure.field];
    (document.getElementById(of) ?? document.getElementById(`${of}-error`))?.focus();
  }, [failure]);
  useEffect(() => {
    if (replacing) document.getElementById("token")?.focus();
  }, [replacing]);

  const first = edit ? 2 : 0;
  const id = edit?.id ?? slug(name);
  const repositories = listRepositories(catalog ?? [], edit?.repositories ?? [], chosen);
  const selected = Object.fromEntries(chosen.map((repo) => [repo.id, repo.branch]));
  const lost = new Set(catalog ? repositories.filter((repo) => repo.gone && selected[repo.id]).map((repo) => repo.id) : []);
  const kept = !!connection && !replacing;
  const noRepositories = step === 2 && !!catalog && !repositories.length;
  const count = `${chosen.length} ${chosen.length === 1 ? "repository" : "repositories"}`;
  const [title, text] = [
    ["Where does your code live?", "Falkon reads your repositories so it can answer questions about them. It never writes to them."],
    ["What do your teams call this?", "A Product is a group of repositories that belong together, like everything behind one thing you ship. People ask questions about one Product at a time."],
    edit
      ? [`Which repositories does ${edit.name} read?`, "Falkon answers only from the ones ticked. Nothing changes until you save on the next step."]
      : ["Which repositories belong to it?", "Pick the ones people ask about together. Falkon answers only from these."],
    edit
      ? ["Save these changes?", "Falkon has to read the repositories you chose before it can answer from them."]
      : ["Ready to read your code?", "Check the details. Falkon then copies these repositories to the server it runs on and reads them there."],
  ][step];
  const action =
    step === 0
      ? kept
        ? "Continue to the name"
        : state.provider === "github" ? "Connect to GitHub" : "Connect to GitHub Enterprise"
      : step === 1
        ? "Choose repositories"
        : step === 2
          ? chosen.length ? `Review ${count}` : "Review your choice"
          : lost.size ? "Back to repositories" : edit ? "Save and read again" : "Start reading";
  // Why the button is off, said beside it.
  const missing =
    step === 0 && !kept && !state.token.trim()
      ? "Paste a token to continue"
      : step === 1 && !name.trim()
        ? "Give it a name to continue"
        : step === 2 && catalog && !chosen.length
          ? "Choose at least one repository"
          : step === 3 && !catalog
            ? "Waiting for the list of repositories"
            : "";
  const disabled =
    busy ||
    !!missing ||
    (step === 0 && !kept && !!tokenTooLong(state.token)) ||
    // Without the list of Products the engine still refuses a taken name.
    (step === 1 && !products && !productsError) ||
    (step === 2 && !catalog);
  const nameError = failure?.field === "name" ? failure.message : name.trim() && idTaken(id, products, edit) ? takenMessage : "";

  return (
    <div className="relative isolate flex h-dvh flex-col overflow-hidden [container-type:size]">
      <Horizon at="foot" />
      {/* The held buttons cover the foot: scrolling to a focused control stops above them. */}
      <div className={cn("min-h-0 flex-1 overflow-y-auto", step >= 2 && "max-sm:scroll-pb-32")}>
        <div className="mx-auto grid max-w-[38rem] px-4 pb-16 md:px-6">
          <header className="flex h-16 items-center justify-between gap-4">
            {products?.length ? (
              <Link href="/" aria-label="Falkon, home" className="rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring">
                <Logo />
              </Link>
            ) : (
              <Logo />
            )}
            {edit ? (
              <Button asChild variant="ghost" size="sm">
                <Link href={`/${edit.id}/settings`}>Cancel</Link>
              </Button>
            ) : (
              !!products?.length && (
                <Button asChild variant="ghost" size="sm">
                  <Link href="/">Back to Falkon</Link>
                </Button>
              )
            )}
          </header>
          <main id="main" className="grid gap-6 pt-4 md:pt-[4cqh]">
            <WizardProgress step={step} first={first} />
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (!disabled) void setup.submit(products, catalog);
              }}
              key={step}
              className="grid gap-6 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-300"
            >
              <div className="grid gap-3">
                <h1 ref={heading} tabIndex={-1} className="display rounded-sm text-[1.75rem] leading-tight outline-none [overflow-wrap:anywhere] md:text-[2.25rem]">
                  {title}
                </h1>
                <p className="max-w-[56ch] text-base leading-7 text-muted-foreground">
                  {step === 0 && products?.length === 0
                    ? "Falkon reads your code to answer questions about it, showing the lines each answer comes from. It never writes to it."
                    : text}
                </p>
              </div>
              <div className="grid gap-5">
                {step === 0 && <ConnectStep {...state} onChange={setup.change} onAddress={setup.checkAddress} />}
                {step === 1 && <NameStep name={name} id={id} error={nameError} onName={(value) => setup.change({ name: value })} />}
                {step === 2 && (
                  <>
                    <FieldError id="setup-error" message={failure?.field === "repositories" ? failure.message : ""} />
                    {catalog ? (
                      <RepositoryPicker
                        connectionId={connection!.id}
                        repositories={repositories}
                        selected={selected}
                        onChange={(value) => setup.choose(value, repositories)}
                      />
                    ) : repoError ? (
                      <div role="alert" className="grid justify-items-start gap-3 text-[0.9375rem]">
                        <p className="text-destructive">
                          {repoError instanceof ApiError && repoError.status === 422
                            ? edit
                              ? "The code host refused this Product’s token, so Falkon can’t list its repositories. Index health shows whether the connection is failing."
                              : "The code host no longer accepts this token. Go back and use another one."
                            : "Falkon couldn’t list the repositories. Check that the code host is reachable, then try again. Your choices are kept."}
                        </p>
                        <Button type="button" variant="outline" onClick={() => void reloadRepos()}>
                          Try again
                        </Button>
                      </div>
                    ) : !connection ? (
                      <p role="alert" className="text-destructive">This Product has no code host connection, so its repositories can’t be changed here.</p>
                    ) : (
                      <RepositoryPickerSkeleton />
                    )}
                  </>
                )}
                {step === 3 && (
                  <>
                    <ReviewStep
                      edit={!!edit}
                      host={connection?.host ?? ""}
                      name={name.trim()}
                      id={id}
                      chosen={chosen}
                      missing={lost}
                      onStep={setup.go}
                    />
                    <FieldError id="setup-error" message={failure?.field === "form" ? failure.message : ""} />
                  </>
                )}
              </div>
              <Actions hint={noRepositories ? "" : missing} held={step >= 2}>
                {noRepositories && !edit ? (
                  <Button type="button" size="lg" onClick={() => { setup.go(0); setup.change({ replacing: true }); }}>
                    Use another token
                  </Button>
                ) : (
                  <Button type="submit" size="lg" disabled={disabled} aria-busy={busy || undefined}>
                    {busy && <Spinner data-icon="inline-start" />}
                    {busy ? (step === 0 ? "Checking the token" : "Saving") : action}
                    {!busy && <ArrowRight data-icon="inline-end" />}
                  </Button>
                )}
                {step > first && (
                  <Button type="button" variant="ghost" disabled={busy} onClick={setup.back}>
                    Back
                  </Button>
                )}
                {step === 0 && replacing && (
                  <Button type="button" variant="ghost" disabled={busy} onClick={() => setup.change({ replacing: false, token: "" })}>
                    Keep the current token
                  </Button>
                )}
              </Actions>
            </form>
          </main>
        </div>
      </div>
    </div>
  );
}

/** `held`: on a phone the buttons stay at the foot of the screen, however long the summary above them is. */
function Actions({ hint, held, children }: { hint: string; held: boolean; children: ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-3", held && "max-sm:sticky max-sm:bottom-0 max-sm:-mx-4 max-sm:bg-background max-sm:px-4 max-sm:py-3")}>
      {children}
      {hint && <span className="text-[0.8125rem] text-muted-foreground">{hint}</span>}
    </div>
  );
}
