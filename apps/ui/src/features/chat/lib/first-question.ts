type Deps = {
  /** The storage every tab of this browser shares. */
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
  /** Whether the person can see this tab. */
  visible: () => boolean;
  /** Reports what another tab stored, and this tab being shown or hidden. */
  watch: (changed: () => void) => () => void;
  /** Runs one `run` at a time across tabs. */
  lock: (name: string, run: () => string) => Promise<string>;
};

/** Storage can be blocked by the browser: then the question is not kept, and nothing breaks. */
const safe = <T>(run: () => T, otherwise: T): T => {
  try {
    return run();
  } catch {
    return otherwise;
  }
};

const KEY = "falkon:first-question:";

/**
 * The question a person chooses while Falkon still reads the code: one copy per Product, shared by all tabs. It stays
 * stored until the moment it is sent (`take`), so a failure before that loses nothing, and a page starts it only once.
 */
export function createFirstQuestion({ storage, visible, watch, lock }: Deps) {
  const listeners = new Set<() => void>();
  /** Products whose question this page has started: from then on only the person sends it again. */
  const started = new Set<string>();
  const changed = () => listeners.forEach((listener) => listener());
  const read = (productId: string) => safe(() => storage().getItem(KEY + productId) ?? "", "");
  const write = (productId: string, text: string) => {
    safe(() => (text ? storage().setItem(KEY + productId, text) : storage().removeItem(KEY + productId)), undefined);
    changed();
  };
  const text = (productId: string) => (started.has(productId) ? "" : read(productId));
  const due = (productId: string) => (visible() ? text(productId) : "");
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      const stop = watch(listener);
      return () => {
        listeners.delete(listener);
        stop();
      };
    },
    /** The question waiting in this Product, or "". */
    text,
    /** The same, but only where it may be sent from: the tab the person is looking at. */
    due,
    /** What this page started and could not send, or "". */
    left: (productId: string) => (started.has(productId) ? read(productId) : ""),
    choose(productId: string, question: string) {
      started.delete(productId);
      write(productId, question.trim());
    },
    remove: (productId: string) => write(productId, ""),
    /** The question this page should send now, once; it stays stored until `take`. */
    start(productId: string) {
      const question = due(productId);
      if (question) started.add(productId);
      return question;
    },
    /** Takes it out just before it is sent; "" when another tab did, or it was removed. */
    take: (productId: string) =>
      lock(KEY + productId, () => {
        const question = read(productId);
        if (question) write(productId, "");
        return question;
      }),
    /** The engine refused it, so nothing was stored there: it waits for Retry or a reload. */
    putBack: (productId: string, question: string) => write(productId, question),
    /** Forgets every Product's question: the next person to sign in must not send this one's. */
    clear() {
      safe(() => {
        const all = storage();
        const keys = Array.from({ length: all.length }, (_, index) => all.key(index));
        for (const key of keys) if (key?.startsWith(KEY)) all.removeItem(key);
      }, undefined);
      changed();
    },
  };
}

export const firstQuestion = createFirstQuestion({
  storage: () => localStorage,
  visible: () => document.visibilityState === "visible",
  watch(changed) {
    window.addEventListener("storage", changed);
    document.addEventListener("visibilitychange", changed);
    return () => {
      window.removeEventListener("storage", changed);
      document.removeEventListener("visibilitychange", changed);
    };
  },
  // shortcut: a plain HTTP address has no locks. There, two windows visible side by side could both send if both read the
  // question within the few milliseconds one's removal needs to reach the other; closing that needs a check in the engine.
  lock: async (name, run) => (navigator.locks ? navigator.locks.request(name, run) : run()),
});
