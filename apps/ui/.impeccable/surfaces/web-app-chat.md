---
version: 1
slug: "web-app-chat"
primary_target: "src/features/chat/chat-view.tsx"
related_targets:
  [
    "src/features/chat/components/home.tsx",
    "src/features/chat/components/turn.tsx",
    "src/features/chat/components/sources.tsx",
    "src/features/chat/components/reading.tsx",
    "src/components/layout/workspace-shell.tsx",
  ]
---

# Ask

Mounted by `src/app/(workspace)/[productId]/chat/`, scoped to one Product. System rules are in `DESIGN.md`.

## Scope and mode

Operate. A teammate asks about one Product's code and checks the answer against exact lines. Questions are kept per Product, with follow-ups. No cross-Product questions.

## Approved composition

Blue hour, approved 2026-12-25. Home: one question box on the lit horizon, starter and recent questions. First visit: two sentences and one warm "Try it" button. Answer: a 45rem column with sources beside it from 1280px, in a bottom sheet below that; the question box sits under the answer.

## Direction contract

THESIS: A question, a plain answer, and its proof one press away; no uncited claims and no confident tone on partial answers.

OWN-WORLD: Ink-blue sky, one warm light for proof and next step, dashed outline for what is not known.

STORY: Ask, watch plain progress steps, read, open a source and see its sentence light, note what Falkon couldn't see, ask next.

FIRST VIEWPORT: Sidebar, then a centred heading and the question box across the horizon line.

FORM: Single column that gains a sources column.

FINISH: the finish review listed open items (see the delivery spec); this brief does not record them as closed

## States

Home (first visit, returning); reading before the first index (saved first question, nothing read, all skipped); answering, with Stop; checked; partly checked; refusal; answer that did not finish; conversational reply; stopped or failed with retry; code re-read between answers; reconnecting; loading skeletons.
