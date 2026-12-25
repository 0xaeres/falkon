"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { copyOrSelect } from "./copy";

export type CopyState = "idle" | "copied" | "failed";

/** One copy button's state. "copied" passes after a moment; "failed" stays as long as its text is the selection. */
export function useCopy(text: string, target: () => Node | null | undefined) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    clearTimeout(timer.current);
    const result = await copyOrSelect(text, target, () => setState("idle"));
    setState(result);
    if (result === "copied") timer.current = setTimeout(() => setState("idle"), 2000);
  }
  return [state, copy] as const;
}

/** Says what happened: aloud when it worked, on screen when it did not. Always mounted, so a screen reader hears it. */
export function CopyNote({ state, className }: { state: CopyState; className?: string }) {
  return (
    <span role="status" className={cn(state === "failed" ? cn("block text-[0.8125rem] leading-5 text-muted-foreground", className) : "sr-only")}>
      {state === "copied" ? "Copied" : state === "failed" ? "Couldn’t copy. The text is selected: copy it with Ctrl+C, ⌘C or your phone’s Copy." : ""}
    </span>
  );
}
