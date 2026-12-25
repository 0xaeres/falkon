import { useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { LogOut, Plus, Search, Settings, type LucideIcon } from "lucide-react";
import { Logo } from "@/components/ui/brand";
import { Kbd } from "@/components/ui/kbd";
import { firstQuestion } from "@/features/chat/lib/first-question";
import { cn } from "@/lib/utils";
import { currentPage, pages } from "../nav";

const noSubscribe = () => () => {};
const shortcut = () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K");

const row = "flex h-10 items-center gap-3 rounded-lg px-3 text-sm transition-colors max-md:h-11";
const quiet = "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground";

function NavLink({ href, label, icon: Icon, current, onNavigate }: { href: string; label: string; icon: LucideIcon; current?: boolean; onNavigate: () => void }) {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      onClick={onNavigate}
      className={cn(row, current ? "bg-accent font-medium text-foreground" : quiet)}
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      {label}
    </Link>
  );
}

async function signOut(failed: () => void) {
  const response = await fetch("/api/auth/sign-out", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  }).catch(() => undefined);
  if (!response?.ok) return failed();
  firstQuestion.clear();
  window.location.assign("/account");
}

/** Everything there is to open: the same content in the desktop column and in the phone's sheet. */
export function Sidebar({
  productId,
  pathname,
  tester,
  beta,
  recent,
  switcher,
  onFind,
  onNavigate,
  onSignOutFailed,
}: {
  productId: string;
  pathname: string;
  tester: boolean;
  beta: boolean;
  recent: ReactNode;
  switcher: ReactNode;
  onFind: (button: HTMLElement) => void;
  onNavigate: () => void;
  onSignOutFailed: () => void;
}) {
  const current = currentPage(pathname).segment;
  const keys = useSyncExternalStore(noSubscribe, shortcut, () => "⌘K");
  return (
    <div className="flex h-full min-h-0 flex-col gap-6 overflow-y-auto p-4">
      <Link
        href={`/${productId}/chat`}
        aria-label="Falkon, go to Ask"
        onClick={onNavigate}
        className="flex h-10 shrink-0 items-center self-start rounded-lg px-2"
      >
        <Logo />
      </Link>
      <button
        type="button"
        onClick={(event) => onFind(event.currentTarget)}
        className="flex h-10 shrink-0 items-center gap-2.5 rounded-lg border bg-sidebar-accent px-3 text-sm text-muted-foreground transition-colors hover:border-input hover:text-foreground max-md:h-11"
      >
        <Search className="size-4" aria-hidden="true" />
        Find or ask
        <Kbd className="ml-auto bg-transparent max-md:hidden">{keys}</Kbd>
      </button>
      <nav aria-label="Main" className="grid shrink-0 gap-1">
        {pages(tester).map((page) => (
          <NavLink
            key={page.segment}
            href={`/${productId}/${page.segment}`}
            label={page.label}
            icon={page.icon}
            current={current === page.segment}
            onNavigate={onNavigate}
          />
        ))}
      </nav>
      {recent}
      <div className="grid shrink-0 gap-1">
        {!tester && (
          <nav aria-label="Product" className="grid gap-1">
            <NavLink href={`/${productId}/settings`} label="Settings" icon={Settings} current={current === "settings"} onNavigate={onNavigate} />
            <NavLink href="/setup" label="Add a Product" icon={Plus} onNavigate={onNavigate} />
          </nav>
        )}
        {beta && (
          <button type="button" className={cn(row, quiet)} onClick={() => void signOut(onSignOutFailed)}>
            <LogOut className="size-4" aria-hidden="true" />
            Sign out
          </button>
        )}
        {switcher}
      </div>
    </div>
  );
}
