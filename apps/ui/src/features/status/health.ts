import type { Product, Status } from "@falkon/contracts";
import type { Tone } from "@/components/ui/primitives";
import { generationAge } from "@/lib/format";
import { currentRepositories, repoState } from "./repo-state";

export interface Health {
  tone: Tone;
  /** The sidebar's line under the Product name. */
  short: string;
  /** The answer to "are the answers up to date?". */
  headline: string;
  detail: string;
  /** Both set when something stopped. */
  works?: string;
  fails?: string;
  action: { kind: "ask" | "retry" | "settings"; label: string } | null;
  /**
   * Set when a new access token can be offered. "main": nothing could be read, so trying again with the same token is
   * unlikely to help. "beside": the token still reads other repositories, so trying again comes first.
   */
  repair?: "main" | "beside";
}

const repositories = (n: number) => `${n} ${n === 1 ? "repository" : "repositories"}`;

/** What the page and its messages both say the trouble is in. */
function facts(product: Product, status: Status) {
  const all = currentRepositories(product, status).map((repo) => ({ repo, label: repoState(repo, status).label }));
  const active = all.filter((one) => one.label !== "Skipped");
  return {
    all,
    active,
    failed: active.filter((one) => one.label === "Failed").map((one) => one.repo),
    unsynced: status.sync === "failed" || status.scenario === "failed",
  };
}

/** What to say when the re-checks after a sync end with no result: never silence, and name what still fails. */
export function gaveUp(product: Product, status: Status | undefined): string {
  const rest = "This page keeps showing the current state.";
  if (status) {
    const { active, failed, unsynced } = facts(product, status);
    if (unsynced || status.build === "failed") {
      const what = !active.length
        ? "there is still nothing to read"
        : failed.length === 1
          ? `${failed[0].name} still could not be read`
          : failed.length
            ? `${failed.length === active.length ? "your" : failed.length} repositories still could not be read`
            : `the last ${unsynced ? "sync" : "indexing run"} still shows as failed`;
      return `Falkon has not reported a new result yet, and ${what}. ${rest}`;
    }
  }
  return `Falkon has not reported a result yet. ${rest}`;
}

/**
 * Index health in the reader's words. The page and the sidebar both read this with the same clock, so they cannot disagree.
 * `seen`: this page showed an index earlier in the visit.
 */
export function health(product: Product, status: Status, now: number, tester = false, seen = false): Health {
  const { all, active, failed, unsynced } = facts(product, status);
  const skipped = all.length - active.length;
  const indexed = !!status.generation; // Ask answers only with an index
  const age = indexed && status.generationAt !== null ? generationAge(status.generationAt, now) : "";
  const aged = age && `, ${age}`;
  const recent = age && `, most recently ${age}`; // the age is the newest read, not every repository's
  const host = product.host || "your code host";

  const ask = { kind: "ask", label: indexed ? "Ask a question" : "Choose a question to ask" } as const;
  /** What a tester cannot do becomes a question, when there is something to answer from. */
  const operator = (kind: "retry" | "settings", label: string) => (!tester ? { kind, label } : indexed ? ask : null);
  // A token can only be replaced where Falkon holds one, and only helps when a sync failed.
  const repairable = !tester && product.provider !== "git" && !!product.connectionId;
  const stopped = (of: Pick<Health, "tone" | "short" | "headline" | "detail" | "repair"> & { fails?: string }): Health => ({
    works: indexed ? `Asking and search, from what Falkon has already read${recent}.` : "Nothing right now. There is nothing to answer from.",
    ...of,
    fails: indexed
      ? (of.fails ?? "Changes made since Falkon read each repository. Falkon cannot see them yet.")
      : "Asking and search, until a repository has been read.",
    detail: tester ? `${of.detail} Ask whoever runs Falkon to look.` : of.detail,
    action: operator("retry", "Try again"),
    repair: repairable ? of.repair : undefined,
  });
  const worth = (what: string) =>
    product.provider === "git"
      ? `Worth checking: whether the repository address can be reached${what}.`
      : `Worth checking: whether ${host} can be reached and the access token can still read ${what ? "these repositories" : "this repository"}.`;

  if (!all.length)
    return {
      tone: "amber",
      short: "Nothing to read",
      headline: "No repositories yet",
      detail: "No index is published yet, because this Product has no repositories.",
      works: "Nothing yet. There is nothing to answer from.",
      fails: "Asking and search, until a repository is added.",
      action: operator("settings", "Choose repositories"),
    };
  if (!active.length)
    return stopped({
      tone: "amber",
      short: "Nothing to read",
      headline: "There is nothing to read",
      repair: unsynced ? "main" : undefined,
      detail: `Falkon skipped every repository. Worth checking: whether they still exist on ${host} and the access token can see them.`,
    });
  if (failed.length) {
    const short = failed.length === 1 ? "1 repository needs you" : `${failed.length} repositories need you`;
    if (failed.length === active.length && failed.length > 1)
      return stopped({
        tone: "amber",
        short,
        repair: "main",
        headline: indexed ? "Your repositories stopped updating" : "Falkon couldn’t read your code",
        detail: `None of the ${failed.length} repositories could be read the last time. ${worth("s")}`,
      });
    const before = failed.filter((repo) => repo.revision);
    const never = failed.filter((repo) => !repo.revision);
    const one = failed.length === 1;
    const named = (list: typeof failed, plural: string) => (list.length === 1 ? list[0].name : `${list.length} ${plural}`);
    const rest = active.length - failed.length;
    const read = active.filter((each) => each.label === "Indexed").length;
    const others = !read
      ? ""
      : read < rest
        ? ` ${read} other ${read === 1 ? "is" : "are"} read.`
        : ` The other ${read === 1 ? "one is" : `${read} are`} read.`;
    return stopped({
      tone: "amber",
      short,
      repair: rest ? "beside" : "main",
      headline: never.length
        ? `Falkon couldn’t read ${named(failed, "repositories")}`
        : `${named(failed, "repositories")} stopped updating`,
      detail: `The last attempt to read ${one ? "it" : "them"} did not finish. ${worth(one ? "" : "s")}${others}`,
      fails: !never.length
        ? `New changes in ${named(before, "repositories")}. Falkon cannot see them yet.`
        : !before.length
          ? `Anything in ${named(never, "repositories")}. Falkon cannot see it yet.`
          : `New changes in ${named(before, "repositories read before")}, and anything in ${named(never, "never read")}. Falkon cannot see them yet.`,
    });
  }
  if (unsynced || status.build === "failed") {
    const lost = indexed ? (unsynced ? "Your code stopped updating" : "The latest update failed") : "Falkon couldn’t read your code";
    return stopped({
      tone: unsynced ? "amber" : "red",
      short: status.build === "failed" ? "Indexing failed" : "Last sync failed",
      headline: lost,
      repair: unsynced ? "main" : undefined,
      detail: unsynced
        ? `The last sync with ${host} did not finish. ${worth("s")}`
        : `The last indexing run did not finish. ${worth("s")}`,
    });
  }
  const read = active.filter((one) => one.repo.state === "indexed").length;
  const left = skipped ? ` ${skipped} ${skipped === 1 ? "was" : "were"} skipped.` : "";
  if (!indexed) {
    // Sync now reads every repository again, so this may not be the first time: nothing here says it is.
    const reported = product.repositories.some((repo) => repo.state);
    const count = reported ? `${read} of ${active.length}` : `${active.length}`;
    return {
      tone: "blue",
      short: `Reading ${count} ${active.length === 1 ? "repository" : "repositories"}`,
      headline: seen ? "Falkon is reading your code again" : "Falkon is reading your code",
      detail: `${reported ? `${read} of ${repositories(active.length)} read so far.` : `${repositories(active.length)} to read.`}${left} Asking works as soon as a repository has been read. You can choose a question while it works.`,
      action: ask,
    };
  }
  if (status.build === "building" || status.scenario === "updating")
    return {
      tone: "blue",
      short: `Updating${aged}`,
      headline: "Answers are catching up",
      detail: `Falkon is reading new changes. Until it finishes, answers use what it has already read${recent}.`,
      action: ask,
    };
  if (status.scenario === "behind" || status.scenario === "partly-behind") {
    const behind = status.scenario === "behind";
    return {
      tone: "amber",
      short: `${behind ? "Behind" : "Partly behind"}${aged}`,
      headline: behind ? "Answers are behind the latest code" : "Some answers may be behind",
      detail: `Newer commits arrived after Falkon read ${behind ? "your code" : "some repositories"}.${age && ` Its most recent read was ${age}.`}`,
      action: ask,
    };
  }
  const which = skipped
    ? `${active.length} of ${repositories(all.length)}`
    : all.length === 1
      ? "the repository"
      : `all ${all.length} repositories`;
  return {
    tone: "green",
    short: `Up to date${aged}`,
    headline: "Answers are up to date",
    detail: `Falkon has read ${which}${recent}, and answers from what it read.${left}`,
    action: ask,
  };
}
