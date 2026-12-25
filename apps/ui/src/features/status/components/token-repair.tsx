"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api/client";
import { createRepair, type RepairPorts } from "../repair";

// aria-disabled keeps keyboard focus, but has to be given the disabled look by hand. Colours, not opacity.
const BUSY =
  "aria-disabled:cursor-default aria-disabled:bg-secondary aria-disabled:text-muted-foreground aria-disabled:shadow-[inset_0_0_0_1px_var(--input)] aria-disabled:hover:bg-secondary aria-disabled:hover:text-muted-foreground aria-disabled:active:scale-100";

/**
 * "Replace access token". The token lives only in the open dialog's field: it is not in React state, has no form name,
 * and is gone once saved, once the dialog closes or once the page is left.
 */
export function TokenRepair({ connectionId, host, offered, primary, sync, after }: {
  connectionId: string;
  host: string;
  /** Whether the button shows. The dialog stays while it is open, whatever the page's state becomes. */
  offered: boolean;
  primary: boolean;
  /** Asks for one sync; throws when the request fails. */
  sync: RepairPorts["sync"];
  /** Where focus goes once the token is saved. */
  after: () => HTMLElement | null;
}) {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement | null>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const saved = useRef(false);
  const left = useRef(false);
  const [repair] = useState(() => createRepair(host));
  const { step, failure } = useSyncExternalStore(repair.subscribe, repair.get, repair.get);
  const busy = step === "checking" || step === "reading";
  // Not a controlled field: React copies a controlled value into the page's HTML, where a token must never be.
  const attach = useCallback((input: HTMLInputElement) => {
    field.current = input;
    return () => {
      input.value = "";
    };
  }, []);
  // Leaving the page keeps it in the DOM: the dialog must not be there, or hold anything, on the way back.
  useLayoutEffect(
    () => () => {
      left.current = true;
      setOpen(false);
      repair.leave();
    },
    [repair],
  );
  useEffect(() => {
    if (step === "unsynced") retry.current?.focus();
    else if (step === "idle" && failure) {
      field.current?.focus();
      field.current?.select();
    }
  }, [step, failure]);
  const ports = (): RepairPorts => ({
    save: async (token) => {
      await api.replaceToken(connectionId, token);
      saved.current = true;
      if (field.current) field.current.value = "";
    },
    sync,
    done: () => setOpen(false),
  });
  function change(next: boolean) {
    // Closing in the middle would hide what became of the token.
    if (!next && repair.busy()) return;
    if (next) saved.current = left.current = false;
    repair.reset();
    setOpen(next);
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      {offered && (
        <DialogTrigger asChild>
          <Button ref={trigger} variant={primary ? "default" : "ghost"}>
            <KeyRound data-icon="inline-start" />
            Replace access token
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        showCloseButton={false}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // Closed because the page was left: focus belongs to wherever the person went.
          if (!left.current) (saved.current ? after() : (trigger.current ?? after()))?.focus();
        }}
      >
        <div className="grid gap-2">
          <DialogTitle className="leading-snug">Replace access token</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            For {host}. Any other Product that uses this connection gets the new token too.
          </DialogDescription>
        </div>
        {/* method="post": should a browser ever submit this itself, nothing may end up in the address. */}
        <form
          method="post"
          noValidate
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void repair.submit(field.current?.value ?? "", ports());
          }}
        >
          {step !== "unsynced" && (
            <div className="grid gap-2">
              <label htmlFor="new-token" className="text-sm font-medium">
                New access token
              </label>
              <Input
                id="new-token"
                type="password"
                autoComplete="off"
                spellCheck={false}
                ref={attach}
                readOnly={busy}
                onChange={() => repair.typed()}
                aria-invalid={!!failure}
                aria-describedby={failure ? "new-token-error new-token-what" : "new-token-what"}
              />
              {failure && (
                <p id="new-token-error" role="alert" className="text-[0.8125rem] leading-5 text-destructive [overflow-wrap:anywhere]">
                  {failure}
                </p>
              )}
              <p id="new-token-what" className="text-[0.8125rem] leading-5 text-muted-foreground">
                <strong className="font-medium text-foreground">Permission it needs.</strong> Fine-grained token: choose the repositories and give{" "}
                <em className="not-italic text-foreground">Contents: Read-only</em>. Classic token: tick <code className="text-foreground">repo</code> for private
                repositories, or only <code className="text-foreground">public_repo</code> for public ones (<code>repo</code> also allows writing, so
                fine-grained is narrower). Falkon stores it encrypted.
              </p>
            </div>
          )}
          {step === "unsynced" && (
            <p role="alert" className="text-sm leading-6 [overflow-wrap:anywhere]">
              {failure}
            </p>
          )}
          <div role="status">
            {busy && (
              <ol className="grid gap-1.5 text-sm">
                <li className="flex items-center gap-2 [overflow-wrap:anywhere]">
                  {step === "checking" ? <Spinner /> : <Check className="size-4 shrink-0 text-success" aria-hidden="true" />}
                  {step === "checking" ? `Checking with ${host}` : `Checked with ${host}`}
                </li>
                {step === "reading" && (
                  <>
                    <li className="flex items-center gap-2">
                      <Check className="size-4 shrink-0 text-success" aria-hidden="true" /> Token saved
                    </li>
                    <li className="flex items-center gap-2">
                      <Spinner /> Reading your code again
                    </li>
                  </>
                )}
              </ol>
            )}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" className={BUSY} aria-disabled={busy || undefined} onClick={() => change(false)}>
              {step === "unsynced" ? "Close" : "Cancel"}
            </Button>
            {step === "unsynced" ? (
              <Button key="retry" ref={retry} type="button" onClick={() => void repair.retry(ports())}>
                Try again
              </Button>
            ) : (
              <Button key="save" type="submit" className={BUSY} aria-disabled={busy || undefined} aria-busy={busy || undefined}>
                {busy && <Spinner data-icon="inline-start" />}
                Check and save
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
