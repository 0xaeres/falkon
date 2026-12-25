import type { Product, Repository, Status } from "@falkon/contracts";

type Shown = { label: string; tone: "green" | "red" | "blue" | "" };

/** The state shown for one repository: the engine's `state` when sent, else derived (named in a gap = Failed, has a revision = Indexed). */
export function repoState(repo: Repository, status: Status): Shown {
  switch (repo.state) {
    case "pending":
      return { label: "Pending", tone: "" };
    case "indexing":
      return { label: "Indexing", tone: "blue" };
    case "indexed":
      return { label: "Indexed", tone: "green" };
    case "failed":
      return { label: "Failed", tone: "red" };
    case "skipped":
      return { label: "Skipped", tone: "" };
  }
  if (status.gaps.some((gap) => gap.detail === repo.id))
    return { label: "Failed", tone: "red" };
  return repo.revision
    ? { label: "Indexed", tone: "green" }
    : { label: "Pending", tone: "" };
}

/** The engine's gaps that report a whole repository, not something it could not read inside one. */
export const REPOSITORY_GAPS: Record<string, "failed" | "skipped"> = {
  "Repository failed to sync": "failed",
  "Repository skipped": "skipped",
};

/**
 * The Product's repositories as the status has them. A status arrives before the Product is read again, so its gaps decide
 * who failed or was skipped. Headline, rows and Details all read this, so they cannot disagree.
 */
export function currentRepositories(product: Product, status: Status): Repository[] {
  const broken = status.scenario === "failed" || status.sync === "failed";
  return product.repositories.map((repo) => {
    const gap = status.gaps.find((one) => one.detail === repo.id && one.title in REPOSITORY_GAPS);
    if (gap) return { ...repo, state: REPOSITORY_GAPS[gap.title] };
    // Nothing is broken any more, so this failure is from the Product read before.
    if (repo.state === "failed" && !broken)
      return { ...repo, state: status.build === "building" ? "indexing" : repo.revision ? "indexed" : "pending" };
    return repo;
  });
}
