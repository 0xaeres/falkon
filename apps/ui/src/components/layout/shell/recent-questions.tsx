import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import type { ThreadSummary } from "@falkon/contracts";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/primitives";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/** The sidebar's recent questions, grouped by day, with new and delete controls. */
export function RecentQuestions({
  productId,
  productName,
  pathname,
  threads,
  threadsError,
  refreshThreads,
  creating,
  onNew,
  onNavigate,
  onDelete,
}: {
  productId: string;
  productName: string;
  pathname: string;
  threads?: ThreadSummary[];
  threadsError: unknown;
  refreshThreads: () => unknown;
  creating: boolean;
  onNew: () => void;
  onNavigate: () => void;
  onDelete: (thread: ThreadSummary) => void;
}) {
  // The row is about to go: keep the keyboard in the list.
  function remove(thread: ThreadSummary, button: HTMLElement) {
    const section = button.closest("section");
    const links = [...(section?.querySelectorAll<HTMLElement>("a") ?? [])];
    const at = links.findIndex((link) => link.getAttribute("href")?.endsWith(`/${thread.id}`));
    (links[at + 1] ?? links[at - 1] ?? section?.querySelector("button"))?.focus();
    onDelete(thread);
  }
  return (
    <section aria-label="Recent questions" className="flex min-h-32 flex-1 flex-col">
      <header className="flex shrink-0 items-center gap-2 pb-1 pl-3">
        <h2 className="flex-1 text-[0.8125rem] text-faint">Recent questions</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          className="max-md:size-11"
          onClick={onNew}
          aria-label="New question"
          title="New question"
          disabled={creating}
        >
          {creating ? <Spinner /> : <Plus />}
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        {threadsError && !threads ? (
          <ErrorState error={threadsError} retry={() => void refreshThreads()} />
        ) : !threads ? (
          <div role="status" aria-label="Loading recent questions" className="flex flex-col gap-2 p-3">
            {[80, 64, 72, 52].map((width) => (
              <Skeleton key={width} className="h-6" style={{ width: `${width}%` }} />
            ))}
          </div>
        ) : threads.length === 0 ? (
          <p className="px-3 py-2 text-[0.8125rem] text-muted-foreground">
            Questions you ask about {productName} are kept here.
          </p>
        ) : (
          ["Today", "Yesterday", "Previous"].map((day, group) => {
            const items = threads.filter((thread) => {
              const elapsed = Date.now() - thread.updatedAt;
              return group === 0
                ? elapsed < 86400000
                : group === 1
                  ? elapsed >= 86400000 && elapsed < 172800000
                  : elapsed >= 172800000;
            });
            return (
              items.length > 0 && (
                <div key={day} className="mb-2">
                  <h3 className="px-3 pt-1 pb-1 text-xs text-faint">{day}</h3>
                  {items.map((thread) => {
                    const current = pathname.endsWith(`/${thread.id}`);
                    return (
                      <div key={thread.id} className="group relative">
                        <Link
                          href={`/${productId}/chat/${thread.id}`}
                          aria-current={current ? "page" : undefined}
                          title={thread.title}
                          onClick={onNavigate}
                          className={cn(
                            "block truncate rounded-lg py-2 pr-9 pl-3 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground max-md:py-3 max-md:pr-12",
                            current && "bg-accent text-foreground",
                          )}
                        >
                          {thread.title}
                        </Link>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Delete question: ${thread.title}`}
                          title="Delete question"
                          onClick={(event) => remove(thread, event.currentTarget)}
                          className="absolute top-1/2 right-0.5 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:size-11 max-md:opacity-100"
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )
            );
          })
        )}
      </div>
    </section>
  );
}
