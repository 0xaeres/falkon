import type { Repository } from "@falkon/contracts";

/** Searches that teach the filter words, with the Product's own names in them. */
export function examples(repositories: Repository[]) {
  const language = repositories.find((repo) => repo.language && !/\s/.test(repo.language))?.language.toLowerCase();
  // repo: takes a pattern, so only a name that needs no escaping; and one no other contains, so leaving it out leaves the rest.
  const skip =
    repositories.length > 1
      ? repositories.findLast((repo) => /^[\w-]+$/.test(repo.name) && !repositories.some((other) => other !== repo && other.name.includes(repo.name)))
      : undefined;
  const list = [
    { query: "file:README", why: "file: matches a file’s path. Every README is a good place to start." },
    ...(language ? [{ query: `import lang:${language}`, why: "lang: keeps one language. Here, what those files bring in." }] : []),
    ...(skip ? [{ query: `TODO -repo:${skip.name}`, why: "-repo: leaves a repository out. Here, unfinished notes in all the others." }] : []),
    { query: "sym:config", why: "sym: finds where something is defined, not every place it is mentioned." },
  ];
  // Always at least three.
  return list.length < 3 ? [{ query: "TODO", why: "A plain word is found wherever it is written. Here, notes left to finish." }, ...list] : list;
}

const FILTER = /(?<=^|\s)-?(sym|file|f|lang|repo|r|rev|reposet|archived|fork|visibility):("[^"]*"|[^\s()]+)/g;
// Narrowest first.
const CAUSES = ["sym", "file", "f", "lang", "rev", "repo", "r", "reposet"];
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

// Quotes, brackets, backslashes and "or" change what a word means. Without a query parser, leave such a search alone.
const plain = (query: string) => !/["\\()]|(^|\s)or(\s|$)/.test(query);

/** The filter most likely to have emptied the results, and the search without it. */
export function likelyCause(query: string) {
  const rank = (match: RegExpMatchArray) => (CAUSES.indexOf(match[1]) + 1 || CAUSES.length + 1) + (match[0].startsWith("-") ? 100 : 0);
  if (!plain(query)) return null;
  const [worst] = [...query.matchAll(FILTER)].sort((a, b) => rank(a) - rank(b));
  if (!worst) return null;
  return { filter: worst[0], rest: tidy(query.slice(0, worst.index) + query.slice(worst.index + worst[0].length)) };
}

/** The words to ask about: without the filters, or as typed when that cannot be told apart. */
export const searchWords = (query: string) => (plain(query) ? tidy(query.replace(FILTER, "")) : query.trim());

/** What looks wrong in a pattern, when something does. */
function patternHint(query: string) {
  const bare = query.replace(/\\./g, "");
  if (bare.split('"').length % 2 === 0) return "A quotation mark may not be closed.";
  const open = bare.replace(/"[^"]*"/g, "");
  if (open.split("(").length !== open.split(")").length) return "A bracket ( ) may not be closed.";
}

const refuses = (pattern: string) => {
  try {
    new RegExp(pattern);
    return false;
  } catch {
    return true;
  }
};

/** The search parser's own refusals: an empty filter or a filter word with a value it does not take. */
function unreadable(query: string) {
  if (/(^|\s)-?[a-z]+:(\s|$)/i.test(query)) return "A filter has nothing after its colon. Add a value, for example file:src.";
  const choice = /(?:^|\s)-?(fork|archived):(?!(?:yes|no|only)(?:\s|$))/i.exec(query);
  if (choice) return `${choice[1]}: takes yes, no or only.`;
  if (/(^|\s)-?visibility:(?!(public|private|any)(\s|$))/i.test(query)) return "visibility: takes public, private or any.";
  return "Falkon could not read this search. Check the filters, or put the whole text in quotes to search for it as written.";
}

/**
 * What to say when a search fails. A pattern only the search engine refuses comes back as the same 502 as the search
 * engine being down, so where the query holds a pattern, say both.
 */
export function searchFailure(status: number | undefined, message: string, query: string, regex: boolean): { error: string; bad: boolean } {
  if (status === 400) return { error: unreadable(query), bad: true };
  // file:, sym: and repo: are patterns even with Regex off.
  const filters = [...query.matchAll(/(?:^|\s)-?(?:sym|file|f|repo|r|rev):("[^"]*"|\S+)/g)].map((match) => match[1].replace(/^"|"$/g, ""));
  // The web app words its own failure to reach Falkon differently: that one is not the pattern.
  if (status !== 502 || message !== "Search is unavailable. Try again." || !(regex || filters.some(refuses))) return { error: message, bad: false };
  const hint =
    patternHint(regex ? query : filters.join(" ")) ??
    (regex ? "Check for a stray [ * + or ?, or switch Regex off to search for the text as typed." : "Check the text after file:, sym: or repo:.");
  return { error: `Falkon could not run this search. Either search is unavailable right now, or the pattern can’t be read. ${hint} Then try again.`, bad: false };
}

/** A message is about the text that failed: typing drops it. Results stay. */
export const afterTyping = <T extends object>(outcome: T | null) => (outcome && "error" in outcome ? null : outcome);
