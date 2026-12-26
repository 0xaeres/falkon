import type { EditRequest, Product, Provider, Repository, SetupRequest } from "@falkon/contracts";
import { ApiError } from "@/lib/api/client";
import { slug } from "./wizard-content";

export const TOKEN_LIMIT = 200;
/** The engine's cap: setupRequestSchema.repositories.max in @falkon/contracts, which exports no name for it. */
export const REPOSITORY_LIMIT = 100;
export const limitMessage = `One Product can read at most ${REPOSITORY_LIMIT} repositories. Untick some, or put the rest in another Product.`;

/** A choice, with what it takes to show it when the code host's list no longer has it. */
export type Chosen = { id: string; organization: string; name: string; branch: string };
export type Listed = Repository & { gone?: boolean };
export type HandOff = { href: string; message: string };

/** Where a saved Product goes, and what is said there. */
export const handOff = (id: string, edited: boolean): HandOff => ({
  href: `/${id}/chat`,
  message: edited ? "Saved. Falkon is reading the repositories again." : "",
});

/** The code host's list, after any repository the Product or a choice still names and the list no longer has. */
export function listRepositories(catalog: Repository[], stored: Repository[], chosen: Chosen[]): Listed[] {
  const seen = new Set(catalog.map((repo) => repo.id));
  const gone: Listed[] = [];
  for (const repo of [
    ...stored,
    ...chosen.map((choice) => ({ ...choice, branches: [choice.branch], language: "", revision: "", updated: "" })),
  ]) {
    if (seen.has(repo.id)) continue;
    seen.add(repo.id);
    gone.push({ ...repo, gone: true });
  }
  const own = new Set(stored.map((repo) => repo.id));
  return [...gone, ...catalog.filter((repo) => own.has(repo.id)), ...catalog.filter((repo) => !own.has(repo.id))];
}

export type Field = "host" | "token" | "name" | "repositories" | "form";
export type Failure = { field: Field; message: string };
type Connection = { id: string; host: string; provider: Provider };

export type State = {
  step: number;
  provider: Provider;
  enterpriseHost: string;
  token: string;
  /** The server the token was typed for: it is never sent to another. */
  tokenFor: string;
  /** The token was dropped because the server changed. */
  cleared: boolean;
  connection: Connection | null;
  /** A host is connected and another token is being typed. */
  replacing: boolean;
  name: string;
  chosen: Chosen[];
  busy: boolean;
  failure: Failure | null;
};

export type Ports = {
  connect: (input: { provider: Provider; host: string; method: "token"; token: string }) => Promise<Connection>;
  create: (input: SetupRequest) => Promise<unknown>;
  edit: (id: string, input: EditRequest) => Promise<unknown>;
  /** Re-reads what the save changed. */
  saved: (id: string) => Promise<unknown>;
  open: (to: HandOff) => void;
};

/** An https address with a server name and no sign-in in it, or null. */
function server(value: string): URL | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && url.hostname && !url.username && !url.password && url.href.length <= 200 ? url : null;
  } catch {
    return null;
  }
}

/** Where a token is made, only when the address is certain. */
export function tokenPage(provider: Provider, enterpriseHost: string): string | null {
  if (provider === "github") return "https://github.com/settings/tokens";
  const url = server(enterpriseHost);
  return url && `${url.origin}/settings/tokens`;
}

export const tokenTooLong = (token: string) => {
  const { length } = token.trim();
  return length > TOKEN_LIMIT
    ? `This is ${length} characters. Falkon accepts up to ${TOKEN_LIMIT}. Check that you copied only the token.`
    : "";
};

export const idTaken = (id: string, products: Product[] | undefined, edit?: Product) =>
  !!products?.some((product) => product.id === id && product.id !== edit?.id);

const origin = (state: Pick<State, "provider" | "enterpriseHost">) =>
  server(state.provider === "github" ? "https://github.com" : state.enterpriseHost)?.origin ?? "";

export const takenMessage = "Another Product already uses this name. Choose a different one.";

/** By status and the engine's fixed sentence only: nothing a failure says is shown, so it cannot repeat the token. */
function connectFailure(error: unknown, host: string): Failure {
  if (error instanceof ApiError && error.status === 422)
    return {
      field: "token",
      message: "The code host refused this token. Check that you copied all of it, that it has not expired and that it has the right permission (see How to create a token), then try again. With single sign-on, authorize the token for your organization too.",
    };
  if (error instanceof ApiError && error.message === "The code host could not be reached.")
    return {
      field: "host",
      message: `Falkon couldn’t reach ${host}. Check the server address, and that the computer running Falkon can connect to it, then try again.`,
    };
  return {
    field: "form",
    message: "Falkon couldn’t check the token just now. What you typed is kept. Try again, and if it keeps failing, ask whoever runs Falkon.",
  };
}

function saveFailure(error: unknown, edit: boolean): Failure & { step?: number } {
  const status = error instanceof ApiError ? error.status : 0;
  const message = error instanceof ApiError ? error.message : "";
  if (status === 409 && message.includes("slug exists"))
    return { field: "name", step: 1, message: `${takenMessage} If you just pressed Start reading, it may already be in Falkon.` };
  if (status === 409 && message.includes("already tracked"))
    return { field: "repositories", step: 2, message: `${message} Choose that branch, or leave the repository out.` };
  if (status === 400 && message.includes("repository"))
    return { field: "repositories", step: 2, message: `${message} Untick any repository this token can no longer see, then continue.` };
  if (status === 422)
    return {
      field: "form",
      message: edit
        ? "The code host refused this Product’s token, so nothing changed. Index health shows whether its connection is failing."
        : "The code host no longer accepts the token. Change the code host above and use another token.",
    };
  if (message === "The code host could not be reached.")
    return { field: "form", message: "Falkon couldn’t reach the code host, so nothing was started. Check that it is up, then try again." };
  // Only a refusal (4xx) proves nothing happened. Trying again is safe: a name already created is said above.
  if (status < 400 || status >= 500)
    return {
      field: "form",
      message: edit
        ? "Falkon couldn’t confirm that the changes were saved. Your choices are kept. Try again."
        : "Falkon couldn’t confirm that it started reading. Your choices are kept. Try again.",
    };
  return {
    field: "form",
    message: edit
      ? "Falkon couldn’t save the changes. Your choices are kept. Try again."
      : "Falkon couldn’t start reading. Your choices are kept. Try again.",
  };
}

function initialState(edit: Product | undefined): State {
  const provider: Provider = edit && edit.provider !== "git" ? edit.provider : "github"; // a Product over a plain git connection is never edited here
  return {
    step: edit ? 2 : 0,
    provider,
    enterpriseHost: edit && provider === "github-enterprise" ? `https://${edit.host}` : "",
    token: "",
    tokenFor: "",
    cleared: false,
    connection: edit?.connectionId ? { id: edit.connectionId, host: edit.host, provider } : null,
    replacing: false,
    name: edit?.name ?? "",
    chosen: edit?.repositories.map(({ id, organization, name, branch }) => ({ id, organization, name, branch })) ?? [],
    busy: false,
    failure: null,
  };
}

/**
 * The wizard's choices, kept outside React: a second press, and a reply that lands after the page was left,
 * both have to read the state as it is now, and that is testable without a DOM.
 */
export function createSetup(edit: Product | undefined, ports: Ports) {
  let state = initialState(edit);
  /** Counts the times the page was left. */
  let run = 0;
  const listeners = new Set<() => void>();
  const set = (next: Partial<State>) => {
    state = { ...state, ...next };
    listeners.forEach((listener) => listener());
  };
  const fail = (field: Field, message: string) => set({ failure: { field, message } });
  const go = (step: number) => {
    if (!state.busy) set({ step: Math.max(step, edit ? 2 : 0), replacing: false, token: "", tokenFor: "", cleared: false, failure: null });
  };

  /** Drops a token typed for another server than the one now entered. True when it did. */
  function checkAddress() {
    const at = origin(state);
    if (!state.token || !at) return false;
    if (state.tokenFor && state.tokenFor !== at) {
      set({ token: "", tokenFor: "", cleared: true, failure: null });
      return true;
    }
    if (!state.tokenFor) set({ tokenFor: at });
    return false;
  }

  async function connect() {
    if (state.connection && !state.replacing) return set({ step: 1, failure: null });
    if (checkAddress()) return;
    const token = state.token.trim();
    if (!token) return;
    const url = server(state.provider === "github" ? "https://github.com" : state.enterpriseHost);
    if (!url) return fail("host", "Enter the full server address, starting with https://, for example https://github.example.com.");
    if (tokenTooLong(token)) return fail("token", tokenTooLong(token));
    set({ busy: true, failure: null });
    const started = run;
    try {
      const connection = await ports.connect({
        provider: state.provider,
        host: state.provider === "github" ? "https://github.com" : state.enterpriseHost.trim(),
        method: "token",
        token,
      });
      if (run === started) set({ connection, token: "", tokenFor: "", replacing: false, step: 1, busy: false });
    } catch (error) {
      if (run === started) set({ busy: false, failure: connectFailure(error, url.host) });
    }
  }

  async function save() {
    const id = edit?.id ?? slug(state.name);
    const name = state.name.trim();
    const repositories = state.chosen.map(({ id, branch }) => ({ id, branch }));
    set({ busy: true, failure: null });
    const started = run;
    try {
      if (edit) await ports.edit(id, { name, repositories });
      else {
        const { id: connectionId, host, provider } = state.connection!;
        await ports.create({ id, name, provider, host, connectionId, repositories });
      }
    } catch (error) {
      if (run !== started) return;
      const { step = state.step, ...failure } = saveFailure(error, !!edit);
      return set({ busy: false, step, failure });
    }
    // busy stays: the page is leaving, and a second press must not start another. A failed re-read must not stop the hand-off.
    await ports.saved(id).catch(() => {});
    if (run === started) ports.open(handOff(id, !!edit));
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    change(next: Partial<State>) {
      const patch: Partial<State> = { ...next, failure: null };
      // What decides the server, and what is sent to it, hold still while it is being checked.
      if (state.busy && (next.provider !== undefined || next.enterpriseHost !== undefined || next.token !== undefined)) return;
      if (next.token !== undefined) Object.assign(patch, { tokenFor: next.token && (origin({ ...state, ...next }) || state.tokenFor), cleared: false });
      if (next.provider && next.provider !== state.provider && state.token) Object.assign(patch, { token: "", tokenFor: "", cleared: true });
      set(patch);
    },
    checkAddress,
    /** Takes the picker's ticks and branches; `listed` names the newly ticked. */
    choose(next: Record<string, string>, listed: Repository[]) {
      const known = new Map([...state.chosen, ...listed].map((repo) => [repo.id, repo]));
      set({
        failure: null,
        chosen: Object.entries(next).map(([id, branch]) => {
          const { organization, name } = known.get(id)!;
          return { id, organization, name, branch };
        }),
      });
    },
    go,
    back: () => go(state.step - 1),
    /** Leaving the page, by any way out: everything goes. An edit starts again from the Product as it is now. */
    reset(now: Product | undefined = edit) {
      edit = now;
      run++;
      set(initialState(edit));
    },
    /** The one button of each step, and Enter. `visible` is the code host's list, once it has arrived. */
    async submit(products: Product[] | undefined, visible: Repository[] | undefined) {
      if (state.busy) return;
      if (state.step === 0) return connect();
      if (state.step === 1) {
        const id = slug(state.name);
        if (!state.name.trim()) return;
        if (!id) return fail("name", "Use at least one letter from a to z, or a number.");
        if (idTaken(id, products, edit)) return fail("name", takenMessage);
        return set({ step: 2, failure: null });
      }
      if (!state.chosen.length) return;
      if (state.chosen.length > REPOSITORY_LIMIT) return set({ step: 2, failure: { field: "repositories", message: limitMessage } });
      if (state.step === 2) return set({ step: 3, failure: null });
      if (!visible) return;
      if (state.chosen.some((choice) => !visible.some((repo) => repo.id === choice.id)))
        return set({
          step: 2,
          failure: { field: "repositories", message: "Some chosen repositories are no longer visible to this token. Untick them, or use a token that can see them." },
        });
      await save();
    },
  };
}
export type Setup = ReturnType<typeof createSetup>;
