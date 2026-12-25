import { useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronsUpDown, Plus } from "lucide-react";
import type { Product, Status } from "@falkon/contracts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StateDot, type Tone } from "@/components/ui/primitives";
import { currentMinute, subscribeMinute } from "@/features/status/use-minute";
import { healthLine, switchHref } from "../nav";

/** The colour of a Product's state, wherever the Product is named. */
export const scenarioTone = (scenario: Product["scenario"]): Tone =>
  scenario === "current"
    ? "green"
    : scenario === "updating" || scenario === "building"
      ? "blue"
      : scenario === "failed"
        ? "red"
        : "amber";

/** The foot of the sidebar: which Product this is, how fresh its index is, and every other Product. */
export function ProductSwitcher({
  productId,
  product,
  products,
  status,
  pathname,
  tester,
  onNavigate,
}: {
  productId: string;
  product: Product;
  products?: Product[];
  status?: Status;
  pathname: string;
  tester: boolean;
  onNavigate: () => void;
}) {
  const router = useRouter();
  // No clock while prerendering: the age appears once the browser has the page.
  const now = useSyncExternalStore(subscribeMinute, currentMinute, () => 0);
  const health = healthLine(product, status, now);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Switch Product: ${product.name}, ${health.text}`}
        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[0.8125rem] transition-colors hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent"
      >
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate font-medium text-foreground">{product.name}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <StateDot tone={health.tone} />
            <span className="truncate">{health.text}</span>
          </span>
        </span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={6} className="w-(--radix-dropdown-menu-trigger-width)">
        <DropdownMenuLabel className="text-xs font-normal text-faint">Products</DropdownMenuLabel>
        {products?.map((entry) => (
          <DropdownMenuItem
            key={entry.id}
            onSelect={() => {
              onNavigate();
              router.push(switchHref(entry.id, pathname));
            }}
            className="gap-2.5 max-md:min-h-11"
          >
            <StateDot tone={scenarioTone(entry.scenario)} />
            <span className="flex-1 truncate">{entry.name}</span>
            {entry.id === productId && <Check aria-label="Current Product" />}
          </DropdownMenuItem>
        ))}
        {!tester && <DropdownMenuSeparator />}
        {!tester && (
          <DropdownMenuItem asChild className="gap-2.5 max-md:min-h-11">
            <Link href="/setup">
              <Plus />
              Add a Product
            </Link>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
