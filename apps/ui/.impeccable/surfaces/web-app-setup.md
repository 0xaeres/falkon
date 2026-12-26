---
version: 1
slug: "web-app-setup"
primary_target: "src/features/setup/setup-wizard.tsx"
related_targets:
  ["src/features/setup/repository-picker.tsx", "src/app/setup/page.tsx"]
---

# Product setup

Served at `/setup`; `/setup?edit=<productId>` uses the last two steps. System rules are in `DESIGN.md`.

## Scope and mode

Operate. Four steps: Connect, Name, Repositories, Review. Finishing opens Ask, which shows "Reading your code" until the first index exists.

## Approved composition

Blue hour, approved 2026-12-25. A 38rem column: logo, step count, a question as heading, one sentence, fields, one warm button with the reason it is off beside it. The horizon sits at the foot. On phones the buttons stick to the foot on Repositories and Review.

## Direction contract

THESIS: One idea per screen; errors sit beside the field with the next step; nothing is claimed before the engine confirms it.

OWN-WORLD: Blue hour, with code host logos on white tiles.

STORY: Connect a host, name the Product and see its permanent id, pick repositories and branches, review, start reading.

FIRST VIEWPORT: "Where does your code live?", two host choices, the token field, the connect button.

FORM: Linear wizard with choices kept when going back.

FINISH: the finish review listed open items (see the delivery spec); this brief does not record them as closed

## States

Token empty, too long, refused; host unreachable or address not https; token cleared after an address change; name taken; no repositories visible; over 100 repositories; repository no longer visible; list failed; save refused or failed. The token is never in the address, browser storage or a message.
