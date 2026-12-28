import type { ReactNode } from "react";

/** The page Ask is drawn on: the horizon is placed and sized by it, and nothing in it reaches the sidebar. */
export function AskFrame({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden [--home-line:max(45cqh,20rem)] [container-type:size]">
      {children}
    </div>
  );
}
