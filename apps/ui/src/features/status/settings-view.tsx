"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useSWRConfig, type ScopedMutator } from "swr";
import { Pencil } from "lucide-react";
import type { KnowledgeActionRequest, Status } from "@falkon/contracts";
import { useWorkspace } from "@/components/layout/workspace-shell";
import { ProviderLogo } from "@/components/ui/brand";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Notice } from "@/components/ui/primitives";
import { api, ApiError, keys } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { firstQuestion } from "@/features/chat/lib/first-question";
import { agentToolsNote } from "./agent-tools";
import { knowledgeLine } from "./knowledge";

const ACTIONS = [
  ["scan", "Scan"],
  ["delete", "Delete"],
  ["include", "Include"],
] as const;

/** Delete destroys generated docs (regenerating costs model tokens): its first press only arms a confirmation. */
export function press(
  armed: string,
  repo: string,
  action: KnowledgeActionRequest["action"],
) {
  return action === "delete" && armed !== repo
    ? { armed: repo, send: false }
    : { armed: "", send: true };
}

/** Only a refusal (4xx) proves nothing happened; a lost answer or a server failure may have come after the change. */
function unanswered(error: unknown, refused: string, unknown: string) {
  if (!(error instanceof ApiError) || error.status >= 500) return `${unknown} Reload the page to check before trying again.`;
  return `${refused} ${error.message.replace(/ ?Try again\.$/, "")} Reload the page, then try again.`;
}

/** Makes a change, then reads the page again, and says which of the two failed; "" when both worked. */
export async function changeThenReload(subject: string, change: () => Promise<unknown>, reload: () => Promise<unknown>) {
  try {
    await change();
  } catch (error) {
    return unanswered(error, `${subject} was not changed.`, `Falkon could not confirm the change to ${subject}.`);
  }
  try {
    await reload();
  } catch {
    return `The change to ${subject} was accepted, but this page could not refresh. Reload the page to see it.`;
  }
  return "";
}

/** Deletes the Product, drops its cached reads, and leaves for /setup. Returns the error text, or "" on success. */
export async function removeProduct(
  id: string,
  mutate: ScopedMutator,
  push: (path: string) => void,
) {
  try {
    await api.deleteProduct(id);
  } catch (error) {
    return unanswered(error, "The Product was not deleted.", "Falkon could not confirm that the Product was deleted.");
  }
  // A new Product with the same id must not send the question chosen for this one.
  firstQuestion.remove(id);
  // Leave first: a refetch of the now-404 Product must not flash an error on this page.
  push("/setup");
  await mutate(
    (key) =>
      key === keys.products ||
      (typeof key === "string" &&
        (key === keys.product(id) || key.startsWith(`${keys.product(id)}/`))),
    undefined,
    { revalidate: false },
  );
  return "";
}

/** The dialog body: the red button enables only on the exact slug (GitHub pattern). */
export function DeleteForm({
  slug,
  typed,
  busy,
  error,
  onType,
  onConfirm,
}: {
  slug: string;
  typed: string;
  busy: boolean;
  error: string;
  onType: (value: string) => void;
  onConfirm: () => void;
}) {
  return (
    <>
      <label className="grid gap-2 text-sm">
        <span className="[overflow-wrap:anywhere]">
          Type <code className="font-mono">{slug}</code> to confirm.
        </span>
        <Input
          value={typed}
          onChange={(event) => onType(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      {error && <Notice tone="err">{error}</Notice>}
      <DialogFooter>
        <Button
          variant="destructive"
          disabled={typed !== slug || busy}
          onClick={onConfirm}
        >
          Delete Product
        </Button>
      </DialogFooter>
    </>
  );
}

/** One purpose: a plain heading, a sentence, its controls. */
function Group({ title, sentence, action, children, className }: { title: string; sentence: ReactNode; action?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <section className={cn("grid gap-4 border-t pt-8", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="text-base font-medium">{title}</h2>
          <p className="max-w-[55ch] text-[0.9375rem] leading-6 text-muted-foreground [overflow-wrap:anywhere]">{sentence}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function DangerZone({ id }: { id: string }) {
  const { mutate } = useSWRConfig();
  const router = useRouter();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function confirm() {
    setBusy(true);
    setError("");
    const message = await removeProduct(id, mutate, router.push);
    // Success navigates away: stay busy so a second click cannot send a second DELETE.
    if (message) {
      setError(message);
      setBusy(false);
    }
  }
  return (
    <Group
      className="mt-12 border-destructive/50"
      title="Delete this Product"
      sentence="Deleting a Product removes its chats and any repositories no other Product needs. This cannot be undone."
      action={
        <Dialog
          onOpenChange={() => {
            setTyped("");
            setError("");
          }}
        >
          <DialogTrigger asChild>
            <Button variant="outline" className="text-destructive">
              Delete Product
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="[overflow-wrap:anywhere]">Delete {id}?</DialogTitle>
              <DialogDescription>This removes the Product and its chats for good.</DialogDescription>
            </DialogHeader>
            <DeleteForm
              slug={id}
              typed={typed}
              busy={busy}
              error={error}
              onType={setTyped}
              onConfirm={() => void confirm()}
            />
          </DialogContent>
        </Dialog>
      }
    />
  );
}

/** The per-Product agent tools switch: on follows the operator flag, off turns the tier off for this Product. */
function AgentTools({ id, setting }: { id: string; setting: NonNullable<Status["agentTools"]> }) {
  const { refreshStatus } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const note = agentToolsNote(setting);
  async function change(on: boolean) {
    setBusy(true);
    setError("");
    // Read directly first: the cached refresh swallows its own failure.
    setError(
      await changeThenReload(
        "Agent tools",
        () => api.agentTools(id, { agentTools: on ? null : false }),
        async () => {
          await api.status(keys.status(id));
          await refreshStatus();
        },
      ),
    );
    setBusy(false);
  }
  return (
    <Group
      title="Agent tools"
      sentence={<>Let agents connected to this Product ask questions and list models over MCP.{note && <> {note}</>}</>}
      action={
        <label className="flex min-h-11 min-w-11 cursor-pointer items-center gap-2 px-1 text-sm">
          {busy && <Spinner className="text-muted-foreground" />}
          <Switch checked={!setting.off} disabled={busy} onCheckedChange={(on) => void change(on)} aria-label="Agent tools" />
        </label>
      }
    >
      {error && <Notice tone="err">{error}</Notice>}
    </Group>
  );
}

export function SettingsView() {
  const { product, status, refresh } = useWorkspace();
  const [busy, setBusy] = useState("");
  const [armed, setArmed] = useState("");
  const [actionError, setActionError] = useState("");
  const kb = status?.knowledge;
  const kbLine = knowledgeLine(kb);
  // One request at a time: a double click cannot send the same action twice.
  async function ask(repo: string, action: KnowledgeActionRequest["action"]) {
    if (busy) return;
    const step = press(armed, repo, action);
    setArmed(step.armed);
    if (!step.send) return;
    setBusy(repo);
    setActionError("");
    const name = product.repositories.find((entry) => entry.id === repo)?.name ?? repo;
    setActionError(
      await changeThenReload(
        name,
        () => api.knowledge(product.id, { repo, action }),
        async () => {
          await api.status(keys.status(product.id));
          await refresh();
        },
      ),
    );
    setBusy("");
  }
  return (
    <div className="mx-auto grid w-full max-w-[45rem] grid-cols-[minmax(0,1fr)] content-start gap-8 px-4 pt-8 pb-24 md:px-6 md:pt-16">
      <header className="grid gap-2">
        <h1 className="display text-2xl leading-tight md:text-[2rem]">Settings</h1>
        <p className="text-base leading-7 text-muted-foreground [overflow-wrap:anywhere]">{product.name}</p>
      </header>
      <Group
        title="Repositories"
        sentence="The code this Product covers: add or remove repositories, or change a branch."
        action={
          <Button asChild variant="outline">
            <Link href={`/setup?edit=${product.id}`}>
              <Pencil data-icon="inline-start" />
              Edit repositories
            </Link>
          </Button>
        }
      >
        <dl className="grid gap-4 text-[0.9375rem] sm:grid-cols-3">
          <div className="min-w-0">
            <dt className="text-[0.8125rem] text-muted-foreground">productId</dt>
            <dd className="font-mono text-[0.8125rem] [overflow-wrap:anywhere]">{product.id}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[0.8125rem] text-muted-foreground">Code host</dt>
            <dd className="flex items-center gap-2">
              <ProviderLogo provider={product.provider} size={12} className="p-1" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{product.host}</span>
            </dd>
          </div>
          <div>
            <dt className="text-[0.8125rem] text-muted-foreground">Repositories</dt>
            <dd>{product.repositories.length} connected</dd>
          </div>
        </dl>
      </Group>
      {kb && (
        <Group
          title="Knowledge base"
          sentence="Written summaries of each repository, checked against its code, that answers can use."
        >
          <p className="text-[0.9375rem]">{kb.state === "off" ? "The knowledge base is turned off in the config." : kbLine}</p>
          {kb.state !== "off" && (
            <>
              <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                Scan writes or refreshes a repository’s summaries, Delete removes them, and Include brings a deleted one back.
              </p>
              {actionError && <Notice tone="err">{actionError}</Notice>}
              <ul className="divide-y">
                {product.repositories.map((repo) => (
                  <li key={repo.id} title={repo.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
                    <div className="min-w-0 flex-1 basis-44 [overflow-wrap:anywhere]">
                      <div className="text-[0.9375rem] font-medium">{repo.name}</div>
                      <div className="text-[0.8125rem] text-muted-foreground">{repo.organization}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {busy === repo.id && <Spinner className="mr-1 text-muted-foreground" />}
                      {ACTIONS.map(([action, label]) => {
                        const confirming = armed === repo.id && action === "delete";
                        return (
                          // aria-disabled, not disabled: a disabled button would drop keyboard focus.
                          <Button
                            key={action}
                            data-action={action}
                            size="sm"
                            variant={confirming ? "destructive" : "outline"}
                            aria-label={`${confirming ? "Confirm delete" : label} ${repo.name}`}
                            aria-disabled={busy !== "" || undefined}
                            className="h-9 aria-disabled:text-muted-foreground"
                            onClick={() => void ask(repo.id, action)}
                          >
                            {confirming ? "Confirm delete" : label}
                          </Button>
                        );
                      })}
                      {armed === repo.id && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-9"
                          onClick={(event) => {
                            event.currentTarget.parentElement?.querySelector<HTMLElement>("[data-action=delete]")?.focus();
                            setArmed("");
                          }}
                        >
                          Cancel
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Group>
      )}
      {status?.agentTools && <AgentTools id={product.id} setting={status.agentTools} />}
      <DangerZone id={product.id} />
    </div>
  );
}
