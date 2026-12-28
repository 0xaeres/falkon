import type { Answer, Repository } from "@falkon/contracts";

const fits = (question: string) => question.length < 70;
const what = (name: string) => {
  const question = `What does ${name} do, and where does it start?`;
  return fits(question) ? question : `What does ${name} do?`;
};

/** shortcut: the first 20 names are enough to find two that fit; look further if a Product ever shows none. */
function together(names: string[]) {
  const near = names.slice(0, 20);
  for (const [i, a] of near.entries())
    for (const b of near.slice(i + 1)) {
      const question = `How do ${a} and ${b} work together?`;
      if (fits(question)) return [question];
    }
  return [];
}

/** Three questions that make sense for any codebase, with the Product's own repository names in them. */
export function starters(repositories: Repository[]): string[] {
  const usable = repositories.filter((repo) => repo.state !== "failed" && repo.state !== "skipped");
  const waiting = (repo: Repository) => Number(repo.state === "pending" || repo.state === "indexing");
  const names = [...new Set((usable.length ? usable : repositories).toSorted((a, b) => waiting(a) - waiting(b)).map((repo) => repo.name))];
  const [first = "this code", second] = names;
  if (!second) return [what(first), `How is ${first} configured?`, `What does ${first} depend on?`];
  return [...together(names), what(first), `What does ${second} depend on?`, `How is ${first} configured?`].slice(0, 3);
}

const TEST = /(^|\/)(tests?|__tests__|specs?)\/|(^|[/._-])(test|spec)s?[._-][^/]*$|(Test|Tests|Spec)\.\w+$/;
/** Settings, documents, and names every folder has: "what uses index?" helps nobody. */
const UNHELPFUL = /\.(md|mdx|txt|json|ya?ml|toml|lock|xml|ini|cfg|properties|csv|svg|html?)$|^(index|main|mod|lib|init|__init__|page|layout|route|app|types|utils?|config|makefile|dockerfile|license|readme)(\.|$)|^\./i;

/** Up to two questions about the files a finished answer cites, leaving out what was asked already. */
export function followUps(answer: Answer, asked: string[] = []): string[] {
  if (answer.kind !== "grounded" && answer.kind !== "partial") return [];
  const paths = [...new Set(answer.evidence.map((source) => source.path))];
  const file = (path: string) => path.split("/").pop()!;
  const tests = paths.filter((path) => TEST.test(path)).map((path) => `What do the tests in ${file(path)} cover?`);
  const names = paths.filter((path) => !TEST.test(path) && !UNHELPFUL.test(file(path))).map((path) => file(path).replace(/\.\w+$/, ""));
  const fresh = (question?: string) => !!question && !asked.some((old) => old.trim().toLowerCase() === question.toLowerCase());
  const uses = names.find((name) => fresh(`What else uses ${name}?`));
  const needs = names.find((name) => name !== uses && fresh(`What does ${name} depend on?`));
  return [
    ...(uses ? [`What else uses ${uses}?`] : []),
    ...[tests.find(fresh) ?? (needs && `What does ${needs} depend on?`)].filter((question) => question !== undefined),
  ];
}
