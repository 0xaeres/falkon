import { Activity, MessageCircle, Plug, Search } from "lucide-react";
import type { Product, Status } from "@falkon/contracts";
import type { Tone } from "@/components/ui/primitives";
import { health } from "@/features/status/health";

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

/** One quiet sentence about the index, shown under the Product's name: Index health's own words, shortened. */
export function healthLine(product: Product, status: Status | undefined, now: number): { tone: Tone; text: string } {
  if (!status) return { tone: "", text: "Checking the index" };
  const { tone, short } = health(product, status, now);
  return { tone, text: short };
}

/** What a thread with no answer yet is listed as. The engine calls it "New thread", which tells a person nothing. */
export const UNANSWERED = "Unanswered question";
export const named = <T extends { title: string }>(thread: T): T => (thread.title === "New thread" ? { ...thread, title: UNANSWERED } : thread);
