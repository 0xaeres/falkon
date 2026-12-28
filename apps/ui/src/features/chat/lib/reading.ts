import type { Product, Repository, Status } from "@falkon/contracts";
import { repoState } from "@/features/status/repo-state";

const WORDS: Record<string, string> = { Pending: "Waiting", Indexing: "Reading", Indexed: "Read" };
/** A repository's state in the reader's words. Before the first index, a repository without a state is one Falkon is on. */
export function readState(repo: Repository, status: Status) {
  const state = !repo.state && !status.generation ? repoState({ ...repo, state: "indexing" }, status) : repoState(repo, status);
  // Read before, so answers still use what was read then.
  if (state.label === "Failed" && repo.revision) return { label: "Update failed", tone: state.tone };
  return { label: WORDS[state.label] ?? state.label, tone: state.tone };
}
/** How many repositories an answer can draw on: the ones that have been read at least once. */
export const readable = (product: Product) =>
  product.repositories.filter((repo) => repo.revision && repo.state !== "skipped").length;
