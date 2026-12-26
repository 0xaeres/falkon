---
name: Falkon
description: "Blue hour: answers about your code, with the lines that prove them."
colors:
  background: "oklch(0.228 0.04 248)"
  card: "oklch(0.262 0.042 248)"
  popover: "oklch(0.29 0.044 248)"
  secondary: "oklch(0.31 0.044 248)"
  muted: "oklch(0.286 0.042 248)"
  accent: "oklch(0.335 0.046 248)"
  sidebar: "oklch(0.205 0.038 249)"
  sidebar-accent: "oklch(0.86 0.05 235 / 0.09)"
  field: "oklch(0.17 0.034 250 / 0.6)"
  code: "oklch(0.178 0.034 250)"
  scrim: "oklch(0.14 0.035 250 / 0.66)"
  foreground: "oklch(0.968 0.008 85)"
  muted-foreground: "oklch(0.79 0.026 235)"
  faint: "oklch(0.72 0.032 240)"
  primary: "oklch(0.878 0.106 84)"
  primary-hover: "oklch(0.915 0.092 86)"
  primary-foreground: "oklch(0.235 0.045 250)"
  border: "oklch(0.86 0.05 235 / 0.13)"
  input: "oklch(0.86 0.05 235 / 0.48)"
  ring: "oklch(0.82 0.09 215)"
  info: "oklch(0.8 0.092 215)"
  success: "oklch(0.83 0.115 168)"
  warning: "oklch(0.785 0.122 45)"
  destructive: "oklch(0.735 0.15 22)"
typography:
  hero: { fontFamily: "Mona Sans", fontSize: "2.5rem", fontWeight: 560, lineHeight: 1.12, letterSpacing: "-0.022em" }
  title: { fontFamily: "Mona Sans", fontSize: "2rem", fontWeight: 560, lineHeight: 1.25, letterSpacing: "-0.022em" }
  lede: { fontFamily: "Mona Sans", fontSize: "1rem", lineHeight: "1.75rem" }
  answer: { fontFamily: "Mona Sans", fontSize: "1.0625rem", lineHeight: 1.75 }
  row: { fontFamily: "Mona Sans", fontSize: "0.9375rem", lineHeight: "1.5rem" }
  body: { fontFamily: "Mona Sans", fontSize: "0.875rem" }
  meta: { fontFamily: "Mona Sans", fontSize: "0.8125rem" }
  mono: { fontFamily: "Geist Mono", fontSize: "0.8125rem", lineHeight: "1.5rem" }
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "16px"
  2xl: "22px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  2xl: "32px"
  3xl: "48px"
  page-top: "64px"
components:
  button-primary: { backgroundColor: "{colors.primary}", textColor: "{colors.primary-foreground}", rounded: "{rounded.lg}", height: "40px", padding: "0 16px" }
  button-primary-hover: { backgroundColor: "{colors.primary-hover}" }
  button-outline: { textColor: "{colors.foreground}", rounded: "{rounded.lg}", height: "40px", padding: "0 16px" }
  button-ghost: { textColor: "{colors.muted-foreground}", rounded: "{rounded.lg}", height: "40px", padding: "0 16px" }
  input: { backgroundColor: "{colors.field}", textColor: "{colors.foreground}", rounded: "{rounded.lg}", height: "44px", padding: "0 14px" }
  navigation-active: { backgroundColor: "{colors.accent}", textColor: "{colors.foreground}", rounded: "{rounded.lg}", height: "40px" }
  source-card: { backgroundColor: "{colors.card}", rounded: "{rounded.xl}" }
  cite-number: { textColor: "{colors.primary}", rounded: "{rounded.md}", size: "20px" }
---

# Design System: Falkon

## Overview

**Creative North Star: "Blue hour"**

An ink-blue sky, and one warm light that means "proof" or "your next step". Everything else stays quiet, so a person who has never seen Falkon can find the next thing to do and check what an answer rests on.

Dark only: `color-scheme: dark`, and `dark:` classes always apply. Tokens live in `src/app/globals.css`; controls are shadcn/ui in `src/components/ui`. Where this file and the code differ, the code wins.

## Colors

The frontmatter names are the CSS variables. Use them through Tailwind (`bg-card`, `text-faint`), not literals.

### Surfaces
- `background`: the page. `sidebar`, `sidebar-accent`: the navigation plane and its hover.
- `card`: source cards, table heads, code blocks in answers. `popover`: menus, dialogs, pop-up messages.
- `secondary`: step numbers, progress tracks, inline code. `accent`: hover and the current item. `muted`: tab lists.
- `field`: inside inputs. `code`: source excerpts, commands, search results. `scrim`: behind dialogs and sheets.

### Text and lines
- `foreground` for what is read first, `muted-foreground` for explanation, `faint` for dates, group labels and line numbers.
- `border` divides. `input` outlines anything a person can fill in or press, at 3:1.

### Warm
`primary` is the one warm colour (`primary-hover` over it, `primary-foreground` on it). It marks the next step (the filled button) and proof (citation numbers, lit sentences, lit source lines, search hits). The code also uses it for progress bars, checked controls, the text caret and selection, the writing cursor, the question box's focus border, the mark's tail feather and the horizon.

### State
- `success`: read, done, up to date. `info`: work in progress, "couldn't see", an in-popover link.
- `warning`: partly behind, gone, skipped by limits, reconnecting. `destructive`: failed, refused, delete.
- `ring`: keyboard focus, nothing else.

A state colour always comes with words.

### Code
Keywords `#c4b5fd`, strings `#86efac`, comments `faint`. Answer code blocks add a few highlight.js colours in `globals.css`.

## Typography

**Sans:** Mona Sans, self-hosted (`public/fonts/MonaSans-latin.woff2`, weight 200 to 900, width 75% to 125%). **Mono:** Geist Mono.

- **Display voice:** the `display` utility (width 112%, weight 560, tracking -0.022em, balanced). Page titles, hero sentences, the wordmark.
- **Page title:** `text-2xl leading-tight md:text-[2rem]`. **Hero:** 1.75rem, then 2.5rem on Ask home; 1.75rem, then 2.25rem on setup and "Reading your code".
- **Lede:** `text-base leading-7 text-muted-foreground`, about 60ch.
- **Answer:** `.answer-prose`, 1.0625rem at 1.75, paragraphs and list items capped at 68ch.
- **Row** (0.9375rem) for questions, repositories and settings text. **Body** (0.875rem) for controls. **Meta** (0.8125rem) for hints and labels. 0.75rem only for the smallest facts.
- **Mono:** paths, ids, commands, source lines, search queries, tool names. Tables and line numbers use tabular numerals.

## Layout

**Page column.** `mx-auto max-w-[45rem] px-4 md:px-6`, starting at `pt-8 md:pt-16`, ending at `pb-24`. A title, a lede, then sections 24 to 48px apart. Index health, Search, Connect and Settings follow this; give a new page the same frame and a skeleton in the same shape. Index health's visible headline is an `h2`; its `h1` is screen-reader only.

**Exceptions.** Setup and "Reading your code" use 38rem and start at `4cqh` and `9cqh` on wide screens. Sign-in, not found and error use `CalmPage`: 26rem, centred, mark, heading, one sentence, next step. Ask home places the question box on the horizon (`--home-line: max(45cqh, 20rem)`). An answer is 45rem, and from 1280px 76rem with a 26rem sources column; narrower screens open sources in a bottom sheet.

**Sidebar.** From 768px, always 256px and labelled: logo, "Find or ask" (Command K or Ctrl K), Ask, Search, Connect an agent, Index health, recent questions by day, Settings, Add a Product, Sign out (beta installs), Product switcher with a one-line health note. Testers get no Connect, Settings or Add a Product. Below 768px: a 56px bar (mark, page name, menu) and a 300px sheet with the same content.

Touch targets grow to about 44px on phones. On phones, setup's buttons stick to the foot on the last two steps.

## Elevation & Depth

Depth comes from surface steps and 1px lines. A thing has a border or a shadow, never both. Cards, rows and panels take a border. Floating things (dialog, sheet, menu, popover, select, pop-up message) take `shadow-lift` (`--lift`: a light inner top edge and a deep soft drop) and no border. The filled button has its own warm glow.

`glass` is the one frosted surface, the question box (28px blur, saturation 1.5). It carries both a border and a shadow, the one exception to the rule; do not copy it.

### Light
The horizon (`components/layout/horizon.tsx`) is drawn behind Ask and setup: full at Ask home, lowered to the foot at half opacity elsewhere. Do not add it to other pages. Proof lights up: the sentence a source supports gets `primary` at 14% with a 3px spread; its source lines get the same tint and a warm line number.

### Motion
Motion answers a change of state. Easing is `--ease-out`, `cubic-bezier(0.16, 1, 0.3, 1)`.

- Controls 200ms; proof light 300ms; page change fades in 150ms; setup steps rise 300ms.
- The question box travels from home into the answer, and source cards move, on a spring (0.55s, bounce 0.1). Only Ask uses `motion`, loaded after the page.
- The horizon moves over 1s, by translate and opacity.
- Waiting: the mark's feather (`catch-light`, 1.4s), a sliding bar for a repository being read (`animate-reading`, 1.6s), `animate-blink` for the writing cursor and working dot, content-shaped skeletons for loading blocks. A percentage is shown only for the whole Product.

With reduced motion, CSS animations and transitions drop to 1ms, `motion` moves nothing, and scripted scrolling jumps (`lib/still.ts`).

## Shapes

`--radius` is 10px. Buttons, inputs and nav rows 10px (`lg`); small buttons and cite numbers 8px (`md`); cards, menus, popovers and dashed blocks 16px (`xl`); dialogs and the question box 22px; pills, the send button and state dots are round. A dashed border means "not proven".

## Components

**Mark** (`components/ui/brand.tsx`): a diving bird in `currentColor` whose tail feather alone takes `primary`, and alone moves. Use `Mark`, or `Logo` with the wordmark "Falkon". Do not recolour the body, redraw it, colour another part, animate it when nothing is loading, or use it as decoration. Files: `public/brand/falkon-mark.svg`, `falkon-app-icon.svg` (favicon and README). Code host logos sit on white tiles (`ProviderLogo`).

**Buttons.** `default` is filled warm, `outline` and `ghost` for the rest, `destructive` for a confirmed delete, `link` rarely. Sizes `sm` 32px, default 40px, `lg` 48px. Hover changes fill; press scales to 0.98. Disabled buttons never fade: text turns `muted-foreground` (`faint` on ghost and link), filled ones turn `secondary`, and `default` gains an `input` inset line. A button that is busy but must keep keyboard focus uses `aria-disabled`, not `disabled`, and shows a spinner.

**Fields.** `field` fill, `input` border, label above, help below, error beside the field in `destructive` with the next step. Focus is a `ring` border plus 3px ring. Token fields are uncontrolled, so the value never reaches page HTML.

**Question box** (`composer.tsx`): large at home, one line under an answer, warm border on focus. It shows a repository count that opens the list, and Send, or Stop while answering.

**Answer.** Question as heading; one line saying how it was checked; prose with cite numbers; "What Falkon couldn't see" (`Unseen`, dashed) for gaps; "Ask next". One source is open at a time. A refusal says why and what to try.

**Question rows.** Full-width rows with an arrow that slides and warms on hover.

**Notices** (`Notice`): info, `warn`, `err`; errors are announced. **Pop-up messages** (sonner): bottom right, above the question box on Ask; errors stay until closed.

**Delete and undo.** Deleting a question hides it and offers Undo for 6 seconds; the request is sent when the message leaves. Deleting a Product needs its id typed.

**Index health.** One sentence answering "are answers current?", then what still works and what doesn't, one next step, repository rows, gaps, and closed Details.

## Do's and Don'ts

- **Do** show at most one filled warm button per screen, on the next step. "Try it" on Ask's first visit and "Ask again" on the newest answer step back to `outline` while the question box holds text.
- **Do** use warm light as evidence or next step. **Don't** add it for decoration.
- **Do** keep focus rings opaque: `ring` or `destructive`, never `ring/50`. The base outline is 2px, offset 2px.
- **Don't** fade disabled field text or labels; use `muted-foreground` and a plain border.
- **Do** give a missing browser feature a way forward. Clipboard refused: select the text and say how to copy it (`useCopy`), or say copying is blocked. Storage blocked: the saved question is not kept and nothing breaks. No Web Locks: send without the lock.
- **Don't** call an unconfirmed result failed. Only a 4xx proves nothing happened; otherwise say Falkon could not confirm it, and what to check.
- **Don't** claim an agent is connected; Falkon cannot see that.
- **Don't** show predicted or unresolved material as proof.

### Speed and size
On the production build at 4x processor slow-down, asking from home, opening a source and changing page must each keep 95% of frames within 20ms with no gap over 100ms. Ask page JavaScript may grow at most 60 KB compressed over the base. Measured 2026-12-25: 95% of frames within 16.8ms in nine runs, longest gap 83ms; 545,670 bytes against 488,455 (+57,215, limit 61,440).

### What tests enforce
`tests/contrast.test.mts`: text tokens 4.5:1 on every surface and on filled controls and state fills; code colours 4.5:1; rings and field borders 3:1; no translucent ring; no faded disabled text in input, select, input group, command, label, button, tabs, toggle and dropdown menu; `dark:` always applies. `tests/ask-view.test.tsx` holds those two step-backs. `setup-flow.test.tsx` and `repair-token.test.mts` hold where a token may go. Nothing checks the border-or-shadow rule, the one-warm rule on other screens, or the speed and size limits.
