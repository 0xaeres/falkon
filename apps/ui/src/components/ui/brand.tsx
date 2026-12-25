import Image from "next/image";
import type { Product } from "@falkon/contracts";
import { cn } from "@/lib/utils";
/** The diving bird. The tail feather is the light: the only part that takes colour, and the only part that moves. */
export function Mark({ size = 24, loading }: { size?: number; loading?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 -3 48 48" fill="currentColor" aria-hidden="true">
      <path fillRule="evenodd" d="M1 4h23c9 0 15 6 16 13q7 2 7 12l-9-4-25 20 8-21L1 4Zm25 10 6 6 3-6Z" />
      <path d="m1 19 15 3-6 15z" className={cn("fill-primary", loading && "animate-[catch-light_1.4s_ease-in-out_infinite] motion-reduce:animate-none")} />
    </svg>
  );
}
export function Logo({ wordmark = true }: { wordmark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 text-[1.0625rem] text-foreground">
      <Mark size={22} />
      {wordmark && <span className="display leading-none">Falkon</span>}
    </span>
  );
}
export function ProviderLogo({
  provider,
  size = 20,
  className,
}: {
  provider: Product["provider"] | "jira" | "confluence";
  size?: number;
  className?: string;
}) {
  const asset = provider === "github-enterprise" ? "github" : provider;
  return (
    <span
      className={cn(
        "inline-grid shrink-0 place-items-center rounded-md bg-white p-1.5",
        className,
      )}
    >
      <Image src={`/brand/${asset}.svg`} alt="" width={size} height={size} />
    </span>
  );
}
