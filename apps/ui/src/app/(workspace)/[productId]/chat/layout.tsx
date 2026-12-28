import type { ReactNode } from "react";
import { Ask } from "@/features/chat/chat-view";

/** Ask lives here, not in the pages: a first question keeps its place on screen when its address becomes `/chat/<id>`. */
export default function AskLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Ask />
      {children}
    </>
  );
}
