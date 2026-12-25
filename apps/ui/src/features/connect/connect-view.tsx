"use client";

import { useRef, type ReactNode } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import { useWorkspace } from "@/components/layout/workspace-shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { starters } from "@/features/chat/lib/suggestions";
import type { Snippets } from "./connect";
import { TOOLS } from "./tools";
import { CopyNote, useCopy } from "./use-copy";

const CLIENTS = [
  {
    id: "claude",
    label: "Claude Code",
    where: "Run this in a terminal. Claude Code registers the server for this machine.",
    note: "Export FALKON_API_KEY before running.",
    check: (server: ReactNode) => <>Start Claude Code and type /mcp. {server} should be listed as connected.</>,
  },
  {
    id: "codex",
    label: "Codex",
    where: "Run this in a terminal. Codex adds the server to its config.",
    note: "Export FALKON_API_KEY, and keep it set when you run Codex.",
    check: (server: ReactNode) => <>Start Codex and type /mcp. {server} should be listed with its tools.</>,
  },
  {
    id: "vscode",
    label: "Copilot (VS Code)",
    where: "Add this to .vscode/mcp.json in your workspace.",
    note: "VS Code asks for the key when the server starts.",
    check: (server: ReactNode) => (
      <>In VS Code, run “MCP: List Servers” from the Command Palette and start it. {server} should show as running. Then use Copilot Chat in Agent mode.</>
    ),
  },
] as const;

function CopyBox({ text, label, file, question, primary }: { text: string; label: string; file?: string; question?: boolean; primary?: boolean }) {
  const code = useRef<HTMLElement>(null);
  const [state, copy] = useCopy(text, () => code.current);
  return (
    <div className="grid min-w-0 justify-items-start gap-3">
      <div className="w-full overflow-hidden rounded-xl border bg-code">
        {file && <div className="border-b px-4 py-1.5 font-mono text-xs text-faint">{file}</div>}
        {question ? (
          <p className="px-4 py-3 text-[0.9375rem] leading-6 [overflow-wrap:anywhere]">
            <span ref={code}>{text}</span>
          </p>
        ) : (
          <pre tabIndex={0} aria-label={label} className="px-4 py-3.5 font-mono text-[0.8125rem] leading-6 break-all whitespace-pre-wrap -outline-offset-2">
            <code ref={code}>{text}</code>
          </pre>
        )}
      </div>
      <Button variant={primary ? "default" : "outline"} aria-label={question ? "Copy the question" : `Copy ${label}`} onClick={() => void copy()}>
        {state === "copied" ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
        {state === "copied" ? "Copied" : question ? "Copy the question" : "Copy"}
      </Button>
      <CopyNote state={state} />
    </div>
  );
}

/** One of the three steps. The number is a place in the list, not progress: Falkon cannot see an agent. */
function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 md:gap-x-4">
      <span aria-hidden="true" className="grid size-8 place-items-center rounded-full bg-secondary text-sm font-medium tabular-nums">
        {n}
      </span>
      <h2 className="flex min-h-8 items-center text-base font-medium">
        <span className="sr-only">Step {n}: </span>
        {title}
      </h2>
      <div className="col-span-2 mt-3 grid min-w-0 gap-3 text-[0.9375rem] leading-6 text-muted-foreground md:col-span-1 md:col-start-2 [&_pre]:text-foreground [&_p>span]:text-foreground">
        {children}
      </div>
    </section>
  );
}

export function ConnectView({ apiKey, isDefault, url, snippets }: { apiKey: boolean; isDefault: boolean; url: string; snippets: Snippets }) {
  const { product } = useWorkspace();
  const question = `Use Falkon: ${starters(product.repositories)[0]}`;
  const server = <code className="text-foreground [overflow-wrap:anywhere]">falkon-{product.id}</code>;
  return (
    <div className="mx-auto grid w-full max-w-[45rem] grid-cols-[minmax(0,1fr)] content-start gap-8 px-4 pt-8 pb-24 md:px-6 md:pt-16">
      <header className="grid gap-3">
        <h1 className="display text-2xl leading-tight md:text-[2rem]">Connect an agent</h1>
        <p className="max-w-[60ch] text-base leading-7 text-muted-foreground [overflow-wrap:anywhere]">
          Your coding agent can then look things up in {product.name}’s code while it works. It connects over MCP (Model Context Protocol), a
          standard way for an agent to use outside tools.
        </p>
      </header>

      <Tabs defaultValue="claude" className="min-w-0 gap-8">
        <Step n={1} title="Choose your client">
          <TabsList aria-label="Your coding agent" className="h-auto! w-full sm:w-fit">
            {CLIENTS.map(({ id, label }) => (
              <TabsTrigger key={id} value={id} className="h-auto min-h-10 min-w-0 px-2 leading-5 whitespace-normal sm:flex-none sm:px-5 sm:whitespace-nowrap">
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Step>
        {CLIENTS.map((client) => (
          // Every panel is in the page so each command stays findable; only the chosen one is shown.
          <TabsContent key={client.id} value={client.id} forceMount className="grid min-w-0 gap-8 data-[state=inactive]:hidden">
            <h2 className="sr-only">{client.label}</h2>
            <Step n={2} title="Add Falkon to it">
              <p>{client.where}</p>
              <CopyBox primary text={snippets[client.id]} label={`${client.label} command`} file={client.id === "vscode" ? ".vscode/mcp.json" : "shell"} />
              {apiKey && <p>{client.note}</p>}
              {isDefault && (
                <p>This address only works on this computer. If your agent runs on another one, set FALKON_MCP_URL where Falkon’s web app runs.</p>
              )}
            </Step>
            <Step n={3} title="Try it">
              <p>{client.check(server)} Falkon can’t see this from here, so check in the client.</p>
              <p>Then paste this question to your agent. A good reply names files and line numbers.</p>
              <CopyBox question text={question} label="Question" />
            </Step>
          </TabsContent>
        ))}
      </Tabs>

      <details className="group border-y">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-lg py-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1">
            <span className="block text-[0.9375rem] font-medium">Details</span>
            <span className="block text-[0.8125rem] text-muted-foreground">The address, how it signs in, and the tools your agent gets.</span>
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-300 group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
        </summary>
        <dl className="grid gap-4 pt-3 pb-6 text-[0.9375rem]">
          <div>
            <dt className="text-[0.8125rem] text-muted-foreground">MCP URL</dt>
            <dd className="font-mono text-[0.8125rem] break-all">{url}</dd>
          </div>
          <div>
            <dt className="text-[0.8125rem] text-muted-foreground">Authentication</dt>
            <dd>{apiKey ? "API key" : "None"}</dd>
          </div>
          <div>
            <dt className="text-[0.8125rem] text-muted-foreground">Tools ({TOOLS.length})</dt>
            <dd>
              <ul aria-label="Tools" className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {TOOLS.map((tool) => (
                  <li key={tool} className="font-mono text-[0.8125rem] text-muted-foreground">
                    {tool}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        </dl>
      </details>
    </div>
  );
}

export function ConnectSkeleton() {
  return (
    <div className="mx-auto grid w-full max-w-[45rem] content-start gap-8 px-4 pt-8 pb-24 md:px-6 md:pt-16">
      <div role="status" aria-label="Loading connect" className="grid gap-3">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-3/4" />
      </div>
      <Skeleton className="h-11 w-full rounded-xl sm:w-96" />
      <Skeleton className="h-24 w-full rounded-xl" />
      <Skeleton className="h-10 w-24" />
    </div>
  );
}
