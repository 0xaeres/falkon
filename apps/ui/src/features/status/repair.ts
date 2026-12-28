import { ApiError } from "@/lib/api/client";
import { refused } from "./sync-notice";

/** The engine's cap: connectionRequestSchema.token in @falkon/contracts. */
const TOKEN_LIMIT = 200;

export type Repair = {
  /** "reading": the token is saved and the sync is being asked for. "unsynced": saved, but that request failed. */
  step: "idle" | "checking" | "reading" | "unsynced";
  failure: string;
};

export type RepairPorts = {
  save: (token: string) => Promise<unknown>;
  /** `again`: asked once already, so look whether that one started before sending another. */
  sync: (again: boolean) => Promise<unknown>;
  done: () => void;
};

/** By status and the route's fixed sentences only, so no message can repeat the token. */
function saveFailure(error: unknown, host: string): string {
  const status = error instanceof ApiError ? error.status : 0;
  const message = error instanceof ApiError ? error.message : "";
  if (status === 422)
    return `${host} refused this token, so nothing changed. The old token is still in place. Check that you copied all of it, that it has not expired and that it has the permission below. With single sign-on, authorize it for your organization too.`;
  if (message === "The code host could not be reached.")
    return `Falkon couldn’t reach ${host}, so nothing was changed. Check that it is up and that the computer running Falkon can connect to it, then try again.`;
  if (status === 404)
    return "Falkon couldn’t find this connection, so nothing was changed. Reload the page. If this comes back, ask whoever runs Falkon where this Product’s token is set.";
  if (status === 401 || status === 403) return "Falkon did not allow this, so nothing was changed. Reload the page, sign in again and retry.";
  if (status === 400) return "Falkon didn’t accept that, so nothing was changed. Paste only the token, then try again.";
  return "Falkon couldn’t confirm that the token was saved. Check that Falkon is running, then try again. Saving the same token twice does no harm.";
}

/**
 * One visit to the dialog, kept outside React so a second press reads the state as it is now.
 * The token is passed through and never kept here.
 */
export function createRepair(host: string) {
  let state: Repair = { step: "idle", failure: "" };
  /** Counts the times the page was left: an answer from before then is nobody's. */
  let run = 0;
  const listeners = new Set<() => void>();
  const set = (next: Repair) => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  const busy = () => state.step === "checking" || state.step === "reading";

  async function sync(ports: RepairPorts, again: boolean) {
    const started = run;
    set({ step: "reading", failure: "" });
    try {
      await ports.sync(again);
    } catch (error) {
      if (run !== started) return;
      const what = refused(error)
        ? `but Falkon did not start reading again. ${(error as Error).message.replace(/ ?Try again\.$/, "")} Try again: you do not need to paste the token.`
        : "but Falkon could not confirm that it started reading again. Try again: Falkon first looks whether it has started, and you do not need to paste the token.";
      return set({ step: "unsynced", failure: `The new token is saved, ${what}` });
    }
    if (run !== started) return;
    set({ step: "idle", failure: "" });
    ports.done();
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    busy,
    async submit(typed: string, ports: RepairPorts) {
      if (state.step !== "idle") return;
      const token = typed.trim();
      if (!token) return set({ step: "idle", failure: "Paste the new token first." });
      if (token.length > TOKEN_LIMIT)
        return set({ step: "idle", failure: `This is ${token.length} characters. Falkon accepts up to ${TOKEN_LIMIT}. Check that you copied only the token.` });
      const started = run;
      set({ step: "checking", failure: "" });
      try {
        await ports.save(token);
      } catch (error) {
        if (run === started) set({ step: "idle", failure: saveFailure(error, host) });
        return;
      }
      if (run === started) await sync(ports, false);
    },
    async retry(ports: RepairPorts) {
      if (state.step === "unsynced") await sync(ports, true);
    },
    /** Another value is being typed: what was said about the last one no longer applies. */
    typed() {
      if (state.step === "idle" && state.failure) set({ step: "idle", failure: "" });
    },
    /** The page was left, by any way out. */
    leave() {
      run++;
      set({ step: "idle", failure: "" });
    },
    /** Called when the dialog closes. A request in flight keeps its state until it lands. */
    reset() {
      if (!busy()) set({ step: "idle", failure: "" });
    },
  };
}
