import { cn } from "@/lib/utils";
import type { CSSProperties, ElementType } from "react";

export interface TextShimmerProps {
  children: string;
  as?: ElementType;
  className?: string;
}

/** A highlight sweeping across text, in CSS. Under reduced motion the text is plain and still. */
export const Shimmer = ({
  children,
  as: Component = "p",
  className,
}: TextShimmerProps) => (
  <Component
    className={cn(
      "relative inline-block animate-shimmer bg-[length:250%_100%,auto] bg-clip-text text-transparent motion-reduce:animate-none",
      "[--bg:linear-gradient(90deg,#0000_calc(50%-var(--spread)),var(--color-background),#0000_calc(50%+var(--spread)))] [background-repeat:no-repeat,padding-box] motion-reduce:[--bg:none]",
      className
    )}
    style={
      {
        "--spread": `${children.length * 2}px`,
        backgroundImage:
          "var(--bg), linear-gradient(var(--color-muted-foreground), var(--color-muted-foreground))",
      } as CSSProperties
    }
  >
    {children}
  </Component>
);
