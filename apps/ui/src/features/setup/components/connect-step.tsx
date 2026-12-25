import { useCallback, useLayoutEffect, useRef } from "react";
import { Check, ExternalLink } from "lucide-react";
import type { Provider } from "@falkon/contracts";
import { Button } from "@/components/ui/button";
import { ProviderLogo } from "@/components/ui/brand";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import { TOKEN_LIMIT, tokenPage, tokenTooLong, type State } from "../lib/setup";
import { providers } from "../lib/wizard-content";
import { FieldError } from "./field-error";

export function ConnectStep({
  provider,
  enterpriseHost,
  token,
  failure,
  connection,
  replacing,
  cleared,
  busy,
  onChange,
  onAddress,
}: Pick<State, "provider" | "enterpriseHost" | "token" | "failure" | "connection" | "replacing" | "cleared" | "busy"> & {
  onChange: (next: Partial<State>) => void;
  /** The server address was left: a token typed for another one is dropped. */
  onAddress: () => void;
}) {
  // Not a controlled field: React copies a controlled value into the page's HTML, where a token must never be.
  const field = useRef<HTMLInputElement | null>(null);
  const attach = useCallback((input: HTMLInputElement) => {
    field.current = input;
    return () => {
      input.value = ""; // the step or the page was left, and a left page keeps its DOM
    };
  }, []);
  useLayoutEffect(() => {
    if (field.current && field.current.value !== token) field.current.value = token;
  }, [token]);
  if (connection && !replacing)
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border p-4">
        <ProviderLogo provider={connection.provider} />
        <p className="flex min-w-0 flex-1 basis-56 items-center gap-2 text-[0.9375rem] font-medium [overflow-wrap:anywhere]">
          <Check className="size-4 shrink-0 text-success" aria-hidden="true" />
          Connected to {connection.host}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => onChange({ replacing: true })}>
          Use another token
        </Button>
      </div>
    );
  const tooLong = tokenTooLong(token);
  const tokenError = tooLong || (failure?.field === "token" ? failure.message : "");
  const hostError = failure?.field === "host" ? failure.message : "";
  const page = tokenPage(provider, enterpriseHost);
  const hostName = page && new URL(page).host;
  return (
    <>
      <div className="grid gap-2">
        <RadioGroup
          aria-label="Code host"
          value={provider}
          onValueChange={(value) => onChange({ provider: value as Provider })}
          disabled={busy}
          className="grid grid-cols-2 gap-3"
        >
          {providers.map((item) => (
            <label
              key={item.id}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors duration-200 sm:p-4",
                provider === item.id ? "border-foreground/50 bg-accent/40" : "hover:bg-accent/40",
              )}
            >
              <ProviderLogo provider={item.id} className="max-sm:hidden" />
              <span className="min-w-0 flex-1">
                <span className="block text-[0.9375rem] font-medium">{item.name}</span>
                <span className="block text-[0.8125rem] leading-5 text-muted-foreground max-sm:sr-only">{item.description}</span>
              </span>
              <RadioGroupItem value={item.id} className="size-5" />
            </label>
          ))}
        </RadioGroup>
        {provider === "github" && <FieldError id="server-url-error" message={hostError} />}
      </div>
      {provider === "github-enterprise" && (
        <div className="grid gap-2">
          <label htmlFor="server-url" className="text-sm font-medium">
            Server address
          </label>
          <Input
            id="server-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            value={enterpriseHost}
            placeholder="https://github.example.com"
            aria-invalid={!!hostError}
            aria-describedby={hostError ? "server-url-error" : undefined}
            disabled={busy}
            onChange={(event) => onChange({ enterpriseHost: event.target.value })}
            onBlur={onAddress}
          />
          <FieldError id="server-url-error" message={hostError} />
        </div>
      )}
      <div className="grid gap-2">
        <label htmlFor="token" className="text-sm font-medium">
          Access token
        </label>
        <Input
          id="token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          ref={attach}
          aria-invalid={!!tokenError}
          aria-describedby={[tokenError && "token-error", cleared && "token-cleared", "token-what"].filter(Boolean).join(" ")}
          disabled={busy}
          onChange={(event) => onChange({ token: event.target.value })}
        />
        <FieldError id="token-error" message={tokenError} />
        {cleared && (
          <p id="token-cleared" role="alert" className="text-[0.8125rem] leading-5 text-warning">
            The token was cleared because the address changed. Paste the token for this server.
          </p>
        )}
        <p id="token-what" className="text-[0.8125rem] leading-5 text-muted-foreground">
          A password you create for one program, so Falkon can read your code. Falkon stores it encrypted. Up to {TOKEN_LIMIT} characters.
        </p>
      </div>
      <details className="text-[0.8125rem] leading-5 text-muted-foreground">
        <summary className="w-fit cursor-pointer rounded-sm text-foreground underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring">
          How to create a token
        </summary>
        <div className="mt-2 grid gap-2">
        <p>
          <strong className="font-medium text-foreground">Permission it needs.</strong> Fine-grained token: choose the repositories and give{" "}
          <em className="not-italic text-foreground">Contents: Read-only</em>. Classic token: tick <code className="text-foreground">repo</code> for private repositories, or only{" "}
          <code className="text-foreground">public_repo</code> for public ones (<code>repo</code> also allows writing, so fine-grained is narrower).
        </p>
        <p>
          <strong className="font-medium text-foreground">Where to create it.</strong>{" "}
          {page ? (
            <a href={page} target="_blank" rel="noreferrer" className="rounded-sm text-foreground underline underline-offset-4 outline-none [overflow-wrap:anywhere] focus-visible:ring-[3px] focus-visible:ring-ring">
              Open the token page on {hostName} <ExternalLink className="inline size-3.5 align-[-2px]" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          ) : (
            "In GitHub Enterprise, open Settings, then Developer settings. A link appears here once the server address is filled in."
          )}
        </p>
        </div>
      </details>
      <FieldError id="setup-error" message={failure?.field === "form" ? failure.message : ""} />
    </>
  );
}
