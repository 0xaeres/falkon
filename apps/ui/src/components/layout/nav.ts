import { Activity, MessageCircle, Plug, Search } from "lucide-react";
import type { Product, Status } from "@falkon/contracts";
import type { Tone } from "@/components/ui/primitives";
import { repoState } from "@/features/status/repo-state";
import { generationAge } from "@/lib/format";

const PAGES = [
  { segment: "chat", label: "Ask", icon: MessageCircle },
  { segment: "search", label: "Search", icon: Search },
  { segment: "connect", label: "Connect an agent", icon: Plug },
  { segment: "status", label: "Index health", icon: Activity },
];
/** The pages a person can open. Beta testers have no Connect. */
export const pages = (tester: boolean) => PAGES.filter((page) => !tester || page.segment !== "connect");

const segment = (pathname: string) => pathname.split("/")[2] || "chat";
export const currentPage = (pathname: string) => {
  const current = segment(pathname);
  return {
    segment: current,
    label: current === "settings" ? "Settings" : (PAGES.find((page) => page.segment === current)?.label ?? "Ask"),
  };
};
/** The same page in another Product. A question belongs to one Product, so an open one becomes Ask. */
export const switchHref = (productId: string, pathname: string) => `/${productId}/${segment(pathname)}`;

/** One quiet sentence about the index, shown under the Product's name. */
export function healthLine(product: Product, status: Status | undefined, now: number): { tone: Tone; text: string } {
  if (!status) return { tone: "", text: "Checking the index" };
  const total = product.repositories.length;
  const failed = product.repositories.filter((repo) => repoState(repo, status).tone === "red").length;
  if (failed)
    return { tone: "amber", text: failed === 1 ? "1 repository needs you" : `${failed} repositories need you` };
  if (status.build === "failed") return { tone: "red", text: "Indexing failed" };
  if (!status.generation) {
    const read = product.repositories.filter((repo) => repo.state === "indexed").length;
    const reported = product.repositories.some((repo) => repo.state);
    const count = reported ? `${read} of ${total}` : `${total}`;
    return { tone: "blue", text: `Reading ${count} ${total === 1 ? "repository" : "repositories"}` };
  }
  if (status.sync === "failed") return { tone: "amber", text: "Last sync failed" };
  const age = status.generationAt === null ? "" : `, ${generationAge(status.generationAt, now)}`;
  if (status.build === "building" || status.scenario === "updating") return { tone: "blue", text: `Updating${age}` };
  if (status.scenario === "behind" || status.scenario === "partly-behind")
    return { tone: "amber", text: `${status.scenario === "behind" ? "Behind" : "Partly behind"}${age}` };
  return { tone: "green", text: `Up to date${age}` };
}
