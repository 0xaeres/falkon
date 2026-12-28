import { CornerDownLeft, MessageCircle, Plus, Settings } from "lucide-react";
import type { Product, ThreadSummary } from "@falkon/contracts";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Mark } from "@/components/ui/brand";
import { StateDot } from "@/components/ui/primitives";
import { pages } from "../nav";
import { scenarioTone } from "./product-switcher";

type Props = {
  tester: boolean;
  productId: string;
  products?: Product[];
  threads: ThreadSummary[];
  text: string;
  onText: (text: string) => void;
  onAsk: (question: string) => void;
  /** Takes a page segment, a path, or a Product to switch to. */
  onGo: (to: { href: string } | { productId: string }) => void;
};

const item = "max-md:min-h-11";

/** Go to a page, open a recent question, switch Product, or ask what was typed. */
export function CommandMenuBody({ tester, productId, products, threads, text, onText, onAsk, onGo }: Props) {
  const question = text.trim();
  const goTo = [
    ...pages(tester).map((page) => ({ ...page, href: `/${productId}/${page.segment}` })),
    ...(tester
      ? []
      : [
          { label: "Settings", icon: Settings, href: `/${productId}/settings` },
          { label: "Add a Product", icon: Plus, href: "/setup" },
        ]),
  ];
  return (
    <Command loop>
      <CommandInput
        value={text}
        onValueChange={onText}
        maxLength={4000}
        placeholder="Type a question, or where to go"
        aria-label="Find or ask"
        className="text-base"
      />
      <CommandList className="max-h-[min(52vh,26rem)] p-1">
        {question && (
          <CommandGroup forceMount heading="Ask">
            <CommandItem forceMount value="ask" onSelect={() => onAsk(question)} className={item}>
              <Mark size={18} />
              <span className="truncate">{`Ask “${question}”`}</span>
              <CornerDownLeft className="ml-auto" />
            </CommandItem>
          </CommandGroup>
        )}
        <CommandGroup heading="Go to">
          {goTo.map(({ href, label, icon: Icon }) => (
            <CommandItem key={href} value={label} onSelect={() => onGo({ href })} className={item}>
              <Icon />
              {label}
            </CommandItem>
          ))}
        </CommandGroup>
        {threads.length > 0 && (
          <CommandGroup heading="Recent questions">
            {/* Without text, the five latest; typing searches them all. */}
            {(question ? threads : threads.slice(0, 5)).map((thread) => (
              <CommandItem
                key={thread.id}
                value={`${thread.title} ${thread.id}`}
                onSelect={() => onGo({ href: `/${productId}/chat/${thread.id}` })}
                className={item}
              >
                <MessageCircle />
                <span className="truncate">{thread.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!!products?.length && (
          <CommandGroup heading="Products">
            {products.map((entry) => (
              <CommandItem key={entry.id} value={`${entry.name} ${entry.id}`} onSelect={() => onGo({ productId: entry.id })} className={item}>
                <StateDot tone={scenarioTone(entry.scenario)} className="mx-[5px]" />
                <span className="truncate">{entry.name}</span>
                {entry.id === productId && <span className="ml-auto text-xs text-muted-foreground">Current</span>}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  );
}
