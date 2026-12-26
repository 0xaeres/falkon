"use client";
import type { FocusEvent, MouseEvent } from "react";
import { usePathname } from "next/navigation";
import { toast, Toaster } from "sonner";
import { UNDO_MS } from "../question-deletes";

/** An error stays until it is dismissed. */
export const showError = (text: string) => void toast.error(text, { duration: Infinity, closeButton: true });
let done: string | number | undefined;
let failed: string | number | undefined;
/** What a sync came to. One result at a time, so opposite messages never show together. */
export const syncMessages = {
  done(text: string) {
    syncMessages.close();
    done = toast.success(text, { duration: 8000 });
  },
  failed(text: string) {
    syncMessages.close();
    failed = toast.error(text, { duration: Infinity, closeButton: true });
  },
  /** A sync with nothing reported: neither good nor bad news. */
  waiting(text: string) {
    syncMessages.close();
    done = toast(text, { duration: 12000, closeButton: true });
  },
  closeDone: () => void (done !== undefined && toast.dismiss(done)),
  close() {
    syncMessages.closeDone();
    if (failed !== undefined) toast.dismiss(failed);
  },
};

/** A short note that something was saved; it leaves by itself. */
export const showDone = (text: string) => void toast.success(text);

export const deleteMessages = {
  // The message's own countdown is the delete's: sonner stops it under the pointer and in a hidden tab.
  offer: (title: string, { undo, commit }: { undo: () => void; commit: () => void }) =>
    void toast(`Deleted "${title}"`, {
      duration: UNDO_MS,
      action: { label: "Undo", onClick: undo },
      onAutoClose: commit,
      onDismiss: commit, // swiped away: delete now
      className: "select-none", // a mouse drag must swipe it, not select its text
      classNames: { title: "line-clamp-2" },
    }),
  failed: (title: string) => {
    const short = title.length > 60 ? `${title.slice(0, 59).trimEnd()}…` : title;
    showError(`Falkon couldn’t confirm that "${short}" was deleted. It is back in your list. Check your connection, then delete it again.`);
  },
};

/** sonner stops its countdowns while a pointer is down on the list, but not for keyboard focus: tell it one is. */
function hold(from: EventTarget, held: boolean) {
  (from as Element)
    .closest("[data-sonner-toaster]")
    ?.dispatchEvent(new PointerEvent(held ? "pointerdown" : "pointerup", { bubbles: true }));
}
const holdOnKeyboardFocus = (event: FocusEvent) => {
  if (event.target.matches(":focus-visible")) hold(event.target, true);
};
const release = (event: FocusEvent | MouseEvent) => {
  const next = "relatedTarget" in event ? (event.relatedTarget as Node | null) : null;
  if (!next || !event.currentTarget.contains(next)) hold(event.target, false);
};

/**
 * Pop-up messages, in the root layout so no change of page removes one that is still counting. On Ask they sit above the
 * question box. All are listed, never stacked behind one another: a delete counts only while its Undo can be seen.
 * shortcut: more than about seven at once run off a phone screen; group them if that ever happens.
 */
export function Messages() {
  const bottom = usePathname().includes("/chat") ? 160 : 16;
  return (
    // A click removes its message, so it releases too.
    <div onFocus={holdOnKeyboardFocus} onBlur={release} onClick={release}>
      <Toaster
        theme="dark"
        position="bottom-right"
        expand
        visibleToasts={100}
        duration={5000}
        offset={{ bottom, right: 16 }}
        mobileOffset={{ bottom, left: 12, right: 12 }}
        // Usable while a dialog or sheet has switched pointer events off for the page.
        className="pointer-events-auto"
        toastOptions={{
          classNames: {
            toast: "rounded-xl! border-0! bg-popover! text-foreground! shadow-lift! font-sans! text-sm!",
            title: "[overflow-wrap:anywhere]",
            actionButton: "h-9! rounded-lg! bg-accent! px-3! text-sm! font-medium! text-foreground!",
            closeButton: "border-input! bg-popover! text-foreground!",
          },
        }}
      />
    </div>
  );
}
