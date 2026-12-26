---
version: 1
slug: "web-app-status"
primary_target: "src/features/status/status-view.tsx"
related_targets:
  [
    "src/features/status/health.ts",
    "src/features/status/components/token-repair.tsx",
    "src/app/(workspace)/[productId]/status/page.tsx",
  ]
---

# Index health

Served at `/<productId>/status`. System rules are in `DESIGN.md`.

## Scope and mode

Operate. Answers "are the answers up to date?", and when something stopped, what to do.

## Approved composition

Blue hour, approved 2026-12-25. One column: the answer as a headline with a sentence; "What still works" and "What doesn't"; a build bar while building; one next step; repository rows; "What Falkon can't fully see" when there are such gaps; a closed Details section with engine status, sync, build, knowledge base, model usage and revisions.

## Direction contract

THESIS: A sentence first, facts on request; never claims a token was refused when the engine did not say why.

OWN-WORLD: Blue hour; state colour always with words.

STORY: Read the sentence, see what still works, press the one button, read the result.

FIRST VIEWPORT: Headline, detail, next step, first repositories.

FORM: Single column.

FINISH: the finish review listed open items (see the delivery spec); this brief does not record them as closed

## States

The rules are in `health.ts`: no repositories, all skipped, some or all failed, sync or build failed, first or repeated reading, updating, behind, partly behind, up to date. Testers get no Sync, token or settings controls. Sync now reports its result once.
