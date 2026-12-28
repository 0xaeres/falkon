# Falkon UI redesign: shared design brief

Two designers (Claude and GPT 6.3 Astra) each build one complete design system and logo from this brief, without seeing the other's work. The human then picks one, or parts of both. The prototypes are throwaway; the chosen system is built properly afterwards.

## What the human asked for

The current UI "feels very PoC", has few modern elements and "is not at all beautiful in any sense". The replacement must be very appealing to the eye, feel lightweight, be beginner friendly, feel buttery smooth, and always direct people to where they should go next or what is expected of them. It should use current UX patterns where they help. It stays on shadcn/ui.

## Decisions (human, 2026-12-25)

1. **First user:** a teammate asking about a codebase they do not know. Home leads with asking a question. Index health shrinks to a quiet line that explains itself only when something needs attention. Setup stays a guided flow.
2. **Theme:** dark only. It must still feel light: air, clarity, luminous type and quick response, not a black void with grey boxes.
3. **Logo:** a brand new mark and wordmark from scratch. The three-bar mark is discarded. The name stays Falkon, with a k.
4. **Feedback:** interface feedback only. The UI always answers an action: progress, success, undo, and errors that name the next step. No answer ratings and no feedback form in this cycle.

## What is wrong today

- Home is a status dashboard. Its headline reads "Partly behind" or "Building first generation", which a newcomer cannot parse, and nothing says what to do about it.
- Six equal fact tiles compete for attention. "Sync: Failed" sits beside "4 / 4 indexed" with no explanation.
- The navigation is unlabelled icons until hovered.
- The empty chat is a logo, a title and a distant input: no example questions, no sense of what is possible.
- Setup drops people on the dashboard, not at their first question.
- Connect hands over a command and never says what success looks like.
- Everything is one grey on another: no hierarchy, warmth or identity.

## Known taste

One consistent grid and one spacing scale, with no one-off paddings. Hand-drawn SVG scenes and isometric line art were rejected before as childish. Glass, if used, must be real frosted glass over something lit, not a flat translucent box, and must do a job. No features, links or buttons that lead nowhere.

## Product truth

Read `apps/ui/PRODUCT.md` and `CONTEXT.md`. Explain or avoid internal words (Product, index, revision, MCP) where a newcomer meets them first; do not rename the domain terms. Never show invented customers, benchmarks or capabilities. Answers cite exact source lines and say when evidence is missing; that honesty is the character of the product and must be visible in the design.

## Deliverable

A clickable prototype inside the real Next.js app at `/prototype`, using the real shadcn components in `apps/ui/src/components/ui`, restyled through tokens in `apps/ui/src/app/globals.css`. All content comes from `apps/ui/src/app/prototype/data.ts` (synthetic; add to it, do not contradict it). No network calls; state lives in memory. Every control on a screen works or is not there.

| Route | Must show |
|---|---|
| `/prototype` | Home. `?state=new` is a first visit: what Falkon is, what to ask, one obvious action. Default is a returning teammate: ask, recent questions, quiet health line. |
| `/prototype/answer` | Asking a question: visible progress steps, the answer arriving, citations, opening the evidence, an unresolved gap stated honestly, and suggested next questions. `?state=done` skips to the finished answer. `?state=abstain` shows Falkon declining to guess. |
| `/prototype/setup` | The four steps (connect a code host, name, choose repositories, review), then indexing progress, then hand-off to a first question. `?step=1..5` opens a step directly. |
| `/prototype/health` | Default: everything current. `?state=attention`: one repository has stopped syncing; say what it means, what still works and the one action that fixes it. |
| `/prototype/connect` | Connect a coding agent: choose a client, copy, and what success looks like. |
| `/prototype/system` | The logo (mark, wordmark, app icon at 16, 24, 32, 64 and 256 px, one-colour version, loading motion), colour, type, spacing, radius, elevation, motion, and every core component in all of its states. |

Also:

- Labelled navigation, a command palette on Cmd or Ctrl K, keyboard focus everywhere, and a mobile layout at 390 px for every route.
- Motion with a purpose: state changes, shared-element or view transitions between home and answer, streaming. 60 fps, transform and opacity first, and a reduced-motion version.
- WCAG AA contrast.
- `apps/ui/src/app/prototype/DIRECTION.md`, at most 90 lines: the idea in one sentence, why this logo, the tokens, type, motion rules, the five UX decisions that most help a newcomer, honest risks, and dependencies used.
- Logo files `apps/ui/public/brand/proto-mark.svg` and `proto-app-icon.svg`.

`motion` and `sonner` are installed for the prototype. Geist is installed. One further open-licence typeface may be self-hosted.
