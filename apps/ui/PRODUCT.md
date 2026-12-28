# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Next.js 16 App Router, React 19, TypeScript (`@falkon/ui`), Tailwind CSS v4 with shadcn/ui. Route Handlers under `src/app/api` forward to the engine (`ENGINE_URL`); the admin token stays on the UI server. Mock data lives in `tests/` only.

## Users

1. **A teammate asking about code they do not know** comes first. They may never have heard "Product", "index" or "MCP", and should always see what to do next.
2. **Whoever runs Falkon** connects a code host, defines Products, keeps them current and connects coding agents.

Coding agents use the engine's MCP endpoint, not this UI. On beta installs, testers sign in, accept a recording notice, and see only Ask, Search and Index health.

## Product Purpose

Falkon is a self-hosted code context engine. It reads a Product's repositories, serves search and read tools over MCP, and answers questions with citations to exact lines, or says why it will not.

## Pages and their next step

| Page | What it is for | Next step |
|---|---|---|
| Ask (`/<productId>/chat`, where `/` leads) | Ask, then check the proof. | Ask; then open a source or ask the next question. |
| Ask before the first index | "Reading your code": progress per repository. | Choose a first question; it is asked once when reading finishes. |
| Search | Exact words in the code. | Try an example, or "Ask about this". |
| Connect an agent | Three steps: choose client, add Falkon, try it. | Copy the command, then paste the test question into the agent. |
| Index health (`/status`) | Are answers up to date, what stopped, what still works. | Ask a question, Try again, Sync now, Replace access token or Choose repositories. |
| Settings | Repositories, knowledge base, agent tools, delete. | Edit repositories. |
| Setup (`/setup`) | Connect, name, choose repositories, review. | Start reading, then Ask. |
| Sign-in, not found, error | One calm screen. | Sign in, Go to Ask, Try again. |

## Positioning

Every answer is scoped to one Product and cites source at a recorded revision. Falkon reports gaps instead of guessing.

## Operating Context

- One self-hosted install. Without beta sign-in there are no user accounts: whoever reaches the port can use it, so wider exposure needs an authenticating proxy.
- MCP access is `AUTH_MODE=none` or `apiKey`. Connect reads `AUTH_MODE` and `FALKON_MCP_URL`.
- Code hosts: GitHub, GitHub Enterprise Server, and git remotes set in config.
- Terms: [CONTEXT.md](../../CONTEXT.md). Architecture: [ADR 0001](../../docs/adr/0001-falkon-architecture.md).

## Voice

Plain sentences. Say what happened, what it means for the reader, and what to do.

| Before | Now |
|---|---|
| "Connect a code host" | "Where does your code live?" |
| "Start indexing" | "Start reading" |
| "No index is published yet. Chat opens when the first one is ready." | "You can choose a question while you wait. Asking works as soon as a repository has been read." |
| "Not enough evidence to answer" | "Falkon isn’t answering this one" |
| A bare verdict as the headline, such as "Needs attention" | "Your code stopped updating" |

Failures name what is still safe: "github.com refused this token, so nothing changed. The old token is still in place." When Falkon cannot tell: "Falkon could not confirm that the update started."

## Domain words

Explain them where a newcomer first meets them; do not rename them.

- **Product** (name step): "A Product is a group of repositories that belong together, like everything behind one thing you ship."
- **MCP** (Connect): "a standard way for an agent to use outside tools."
- **Access token** (setup): "A password you create for one program, so Falkon can read your code."
- **Index:** sentences mostly say Falkon "reads" code. "Index health", Details and Settings keep "index" and `productId`, without explanation there.

Generation ids never appear; people see the index's age.

## Capabilities and Constraints

- The engine reports per-repository state and one percentage for the Product, not why a sync failed. The UI offers a new token as a likely fix and never says the old one was refused.
- Status arrives by one event stream per Product; after Sync now the page also re-checks a limited number of times.
- Suggested questions are built in the browser from repository names and cited files.
- Connect never shows a key.
- Not built: cross-Product questions, light theme, answer ratings, translations.

## Brand Commitments

The name is **Falkon**. The mark is the diving bird with a warm tail feather. Dark only. GitHub appears with its own logo.

## Product Principles

1. **Proof before polish.** Never imply an answer is stronger than its evidence.
2. **One next step.** Each screen says what to do.
3. **Every action answers.**
4. **Do not claim what Falkon cannot see,** including whether an agent is connected.
5. **One Product at a time,** always visible.
6. **Nothing synthetic** in the shipped UI.

## Accessibility & Inclusion

WCAG AA is the floor: 4.5:1 text, labelled state colours, visible focus, keyboard operation, reduced motion, phone layouts.
