/** How long Undo is offered. The delete is sent when its message leaves the screen. */
export const UNDO_MS = 6000;

type Deps = {
  remove: (productId: string, threadId: string) => Promise<void>;
  /**
   * Shows the message with Undo. `commit` is for when the message leaves by itself or is dismissed; nothing else sends the
   * request, so a message that is paused, or gone with the page, sends nothing.
   */
  offer: (title: string, offer: { undo: () => void; commit: () => void }) => void;
  failed: (title: string) => void;
};

/**
 * Delete with undo. A deleted question is hidden at once and stays hidden whatever the live list says. Lives outside
 * React, so it outlasts a Product switch and each request goes to the Product the question belonged to.
 */
export function createQuestionDeletes(deps: Deps) {
  let hidden: ReadonlySet<string> = new Set();
  const deleted = new Set<string>(); // the server said yes; hidden until the list agrees
  const listeners = new Set<() => void>();
  const publish = (next: ReadonlySet<string>) => {
    hidden = next;
    listeners.forEach((listener) => listener());
  };
  const show = (key: string) => publish(new Set([...hidden].filter((other) => other !== key)));
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** `productId/threadId` of every question to leave out of the list. */
    hidden: () => hidden,
    delete(
      productId: string,
      question: { id: string; title: string },
      page: { pathname: string; leave: (href: string) => void; refresh: () => unknown },
    ) {
      const key = `${productId}/${question.id}`;
      if (hidden.has(key)) return;
      publish(new Set(hidden).add(key));
      if (page.pathname.endsWith(`/${question.id}`)) page.leave(`/${productId}/chat`);
      let settled = false;
      deps.offer(question.title, {
        undo() {
          if (settled) return;
          settled = true;
          show(key);
        },
        async commit() {
          if (settled) return;
          settled = true;
          try {
            await deps.remove(productId, question.id);
          } catch {
            show(key);
            deps.failed(question.title);
            return;
          }
          deleted.add(key);
          publish(new Set(hidden)); // the list may have lost the row already: have it looked at again
          page.refresh();
        },
      });
    },
    /** Forgets finished deletes whose row the Product's list no longer has. */
    seen(productId: string, threads: { id: string }[]) {
      const present = new Set(threads.map((thread) => `${productId}/${thread.id}`));
      for (const key of deleted)
        if (key.startsWith(`${productId}/`) && !present.has(key)) {
          deleted.delete(key);
          show(key);
        }
    },
  };
}
