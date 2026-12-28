# Falkon UI redesign: Blue hour

Status: plan approved by the human on 2026-12-25 without changes (gate 1). Written 2026-12-25. Base: `main` at 08e601a. Cycle branch: `loop/ui-redesign`.

## Goal

Replace the look, logo and flow of the Falkon UI with the Blue hour design, so that a teammate who has never seen Falkon knows what to do on every screen, and every action answers them. The UI stays on shadcn/ui.

The visual reference is the prototype on branch `loop/ui-redesign-claude` (worktree `.loop/worktrees/ui-claude`, routes under `/prototype`, rules in `apps/ui/src/app/prototype/DIRECTION.md`). It is throwaway: its look is copied, its code is a starting point only, and it is never merged.

## Decisions

Decided by the human on 2026-12-25:

1. A teammate asking a question comes first. Setup stays guided.
2. Dark only.
3. A new logo; the name stays Falkon.
4. Interface feedback only: progress, success, undo and clear errors. No answer ratings, no feedback form.
5. The Blue hour direction, with Astra's diving-bird mark in Blue hour's colours.

Defaults, which stand if the plan is approved without changes:

6. **Taken from Astra's version:** undo instead of a confirmation dialog when deleting a question, and a repository count in the question box that opens the full list.
7. **Addresses do not change.** Pages keep `/status`, `/chat`, `/search`, `/connect`, `/settings`; only their names change, to Ask, Search, Connect an agent, Index health and Settings. `/` opens Ask instead of the status page.
8. **Suggested questions are built in the browser** from the Product's repository names (home) and from the files an answer cites (after an answer). The engine sends suggestions only with conversational replies today. No model call, no prompt change, no cost. They are less clever than model-written ones.
9. **Deleting a question waits six seconds** before the request is sent; Undo cancels it. Closing the page within that time keeps the question, which is the safe side.
10. **A sync failure can be repaired in place.** The engine can already replace a code host token (`PUT /connections/:id/token`), but the UI has no way to reach it. The UI gains one route and one dialog. The engine does not tell the UI why a sync failed, so the page says what stopped and offers the token as the likely fix; it never claims the token was refused.
11. **Removed:** the sidebar's collapse and hover modes (the sidebar is always labelled), the six fact tiles as the main content of the status page, and the delete confirmation dialog for questions. The facts move into a closed "Details" section, so nothing an operator can read today is lost. Deleting a Product keeps its typed confirmation.
12. **New dependencies:** `motion` (movement between states) and `sonner` (pop-up messages), and one self-hosted font file, Mona Sans (SIL Open Font License, 98 KB).

## What the real data allows

- Progress while indexing is known per repository only as waiting, reading, read, failed or skipped, plus one percentage for the Product. The per-repository bars show movement, not an invented percentage.
- A question in the list has a title and a time, nothing about its outcome. The list shows the time only.
- Beta testers see Ask, Search and Index health only: no Connect, Settings, Sync, setup or token repair. Beta installs also have a Sign out control and a first-visit notice. All of this must keep working.
- The list of repositories is not part of the live event stream. While indexing, the Product is re-read when a status event arrives; nothing polls.

## Baseline, recorded 2026-12-25 on the cycle branch

| Check | Result |
|---|---|
| `pnpm typecheck` (whole workspace, after `pnpm db:generate`) | passes |
| UI tests | 56 and 140 pass, 0 fail |
| API tests | 455 tests: 437 pass, 0 fail, 18 not run |
| Contracts tests | 28 pass |
| UI production build | passes |
| UI lint | already fails: 6 errors, 6 warnings. A slice may not add any |
| `pnpm originality` | not run: needs `ORIGINALITY_REF_DIR`. No prompt or tool text changes in this work |
| Built files, compressed | 2,018,515 bytes of JavaScript (all pages and diagrams together), 18,486 bytes of CSS |
| Prototype, asking from home, development build, processor slowed 4 times | typical frame 16.7 ms, 95% of frames within 16.8 ms, one gap of 150 ms |

`packages/shared/src/opsSmoke.test.ts` hangs in this environment for about 15 minutes a test. The shared tests run without it: `cd packages/shared && node --import tsx --test $(command ls src/*.test.ts | grep -v opsSmoke)`.

## Rules for every slice

- Verify commands, run from the cycle worktree: `pnpm --filter @falkon/ui typecheck`, `pnpm --filter @falkon/ui test`, `pnpm --filter @falkon/ui lint` (no more than 6 errors and 6 warnings), `pnpm --filter @falkon/ui build`.
- Look check: each changed page at 1440 by 900 and 390 by 844 against the mock engine, with no page error, no console error and no sideways scroll. The reviewer sees the pictures beside the prototype's.
- Every control is reachable by keyboard with a visible focus ring. Text contrast is at least 4.5 to 1. With reduced motion on, nothing travels.
- At most one filled warm button per screen. Warm light means "proven" or "your next step", nothing else.
- Internal words (Product, index, MCP) are explained where a newcomer first meets them. Domain terms are not renamed.
- Tests that pin old wording change with the wording; a test that pins behaviour changes only when this spec changes that behaviour.
- `apps/ui` sources are not run through Prettier or `eslint --fix`.
- Agents: Claude builds (`sonnet`, or `opus` for `hard`), Codex reviews read-only with `gpt-6.3-astra`, `loop-verifier` on `haiku` runs the commands. Every slice is a UI slice, so builder and reviewer also read impeccable and its craft floor.

## Slices

### 1. Colours, type, logo and controls

- **Delivers:** every existing page in Blue hour's colours and type with the new bird in the header, browser tab, README and loading state. Layouts are unchanged. Also includes the live-status crash fix already on this branch.
- **Done when:** the three-bar mark is in no tracked file; a new test reads the colour tokens and fails if any text and background pair in use is under 4.5 to 1; the mark is legible at 16 px; `roll.json` and the prototype data file are gone from the cycle branch.
- **Scope:** `globals.css`, `layout.tsx`, `components/ui/*`, `public/brand`, `public/fonts`, `README.md` (logo only).
- **Blocked by:** nothing. **Tier:** standard. **ui:** yes. **Agent:** claude.

- **Result (2026-12-25): kept.** One fix round: focus rings, disabled text, one elevation per surface, and `dark:` styles that followed the computer's setting. 65 and 140 UI tests pass, lint unchanged. Faint text, field borders and one blue were made stronger than in the prototype to pass contrast.

### 2. The frame: navigation, command menu, messages and undo

- **Delivers:** a labelled sidebar with recent questions and the Product switcher, a quiet health line, a phone menu, a Command K menu (go to a page, open a recent question, ask what was typed), pop-up messages, and delete with Undo. `/` opens Ask.
- **Done when:** tests show that Undo sends no delete request, that waiting sends exactly one, that a failed delete brings the question back with an error, and that deleting the open question returns to Ask; testers see only their three pages in the sidebar and in the command menu; switching Products keeps the page.
- **Scope:** `components/layout/**`, `app/page.tsx`, `app/(workspace)/**/layout.tsx`, their tests.
- **Blocked by:** 1. **Tier:** standard. **ui:** yes. **Agent:** claude.

- **Result (2026-12-25): kept.** One fix round. Undo now uses the message's own countdown, so a delete is never sent while its Undo is hidden or under the pointer; the message stays when leaving for setup. The repository list is re-read when a status event changes. Checked in a real browser: undo, one request after the wait, several deletes, a failed delete, focus after Escape. Known limit: more than about seven deletes within six seconds run off a phone screen. Not checked in a browser: the tester view, a hidden tab.

### 3. Ask: from the first question to the proof

- **Delivers:** home with one question box on the lit horizon, starter questions and recent ones; a first visit that explains Falkon in two sentences with one warm button; the box travelling into the answer; plain progress steps; sources beside the answer, where opening one lights the sentence it proves; "What Falkon couldn't see" for gaps; an honest "not enough evidence" page; follow-up questions; and, before the first index exists, a "Reading your code" page where a first question can be chosen and is asked once when reading finishes.
- **Done when:** existing tests for stop, retry, resume after a dropped connection and restoring refused text still pass unchanged in meaning; new tests show that a chosen first question is sent exactly once, survives a reload, is dropped when the person removes it, and never goes to another Product; every citation still opens the right lines; diagrams still render.
- **Scope:** `features/chat/**`, `components/ai-elements/*` as used there, a horizon component, the Product re-read in `use-product-events.ts`.
- **Blocked by:** 2. **Tier:** hard, because the live answer stream and the moving layout share one component. **ui:** yes. **Agent:** claude.

- **Result (2026-12-25): kept.** One fix round for twelve review findings. A first question chosen while the code is read is one copy shared by all tabs, survives a failed start and a reload, and is cleared at sign-out and on the sign-in page. Stop works while the thread is still being made. Production build at 4x CPU slow-down: 95% of frames within 16.8 ms, longest gap 67 ms (measured before the fix round). Browser flows: 46 checks pass.
- **Left for slice 8:** remove the packages nothing imports any more (`react-resizable-panels`, `nanoid`, `@radix-ui/react-use-controllable-state`); copy buttons on code blocks and diagrams inside answers do nothing without a clipboard; opening a thread while a later answer in it is being written shows no progress until it lands. Not checked in a browser: clearing on the sign-in page, resuming a dropped stream, a rendered diagram.
- **Known limit:** on a plain HTTP address two windows visible side by side could both send the chosen first question within the same few milliseconds.

### 4. Guided setup

- **Delivers:** the four steps, one idea per screen, each with one warm button and its reason; errors beside the field with the next step; finishing goes to "Reading your code" instead of the status page. Editing an existing Product uses the same steps.
- **Done when:** tests cover going back without losing choices, a refused token, a taken name, an empty repository list and the hand-off after both create and edit; the token never appears in the address, in stored browser data or in a message.
- **Adversarial cases:** token empty, one character, 201 characters, with spaces around it, refused by the host, host unreachable.
- **Scope:** `features/setup/**`, `app/setup`.
- **Blocked by:** 2. **Tier:** standard. **ui:** yes. **Agent:** claude, because it handles tokens.

- **Result (2026-12-25): kept.** One fix round for eight review findings. A browser check with marked tokens found them only in the connect request of the host they were typed for, and nowhere in addresses, storage, console or page HTML. A Product name whose id came to 64 characters could never be created; fixed. Left for slice 8: on a phone with a long name "Start reading" is below the fold; one unexplained development-only message on Ask about `Date.now()` while prerendering. Not checked in a browser: Cancel while editing.

### 5. Index health

- **Delivers:** a page that opens with one sentence saying whether answers are up to date. When something stopped: what stopped, what still works, what does not, and one button. Below: the repositories, "What Falkon can't fully see", and a closed Details section holding today's facts and usage.
- **Done when:** tests cover every state the engine can send (building, updating, up to date, partly behind, one repository failed, connection failed, everything skipped) and find a plain sentence and the right next action in each; every fact shown today is still on the page; Sync now still reports its result once.
- **Scope:** `features/status/**` except `settings-view.tsx`, `app/(workspace)/[productId]/status`.
- **Blocked by:** 2. **Tier:** standard. **ui:** yes. **Agent:** claude.

- **Result (2026-12-25): kept.** One fix round for nine review findings and three of the coordinator's. The page's rules are tested against the engine's own status function. Engine fact found: "Sync now" marks every repository as being read, so for a while a ready Product cannot be told from a new one; Index health and Ask use wording that is true for both. "What Falkon can't fully see" does not appear with today's engine, which reports only failed and skipped repositories. Left for slice 6: a sync that ends without any reported change gives no message. Not checked in a browser: the tester view.

### 6. Repair a failed connection

- **Delivers:** a "Replace access token" dialog on Index health when a sync has failed. It checks the token with the code host, saves it, starts a sync and says what is happening. It names the host, and says that other Products using the same connection get the new token too.
- **Done when:** the new UI route accepts only a token for one connection and forwards it to the engine's existing route; tests show that a refused token leaves the old one in place and explains itself, that a saved token starts exactly one sync, that testers cannot see the dialog or use the route, and that the token appears in no response, log line, address, message or stored browser data.
- **Adversarial cases:** token empty, one character, 201 characters, with spaces around it, refused, host unreachable, saved but the sync request fails, double click, unknown connection id, extra fields in the request.
- **Scope:** one route under `app/api/connections/[connectionId]/token`, `lib/api/client.ts`, one dialog in `features/status`. The engine does not change.
- **Blocked by:** 5. **Tier:** standard. **ui:** yes. **Agent:** claude, because it handles tokens.

- **Result (2026-12-25): kept.** One fix round for five review findings; the serious one was that the request carrying the token followed redirects, which a browser check reproduced before the fix. Marked tokens were found only in the body of that request. `proxy.ts` does not guard `/api/*`: the engine's beta gate refuses testers (404) and signed-out visitors (401), which a new engine test proves. Known limits that need an engine change: the engine checks a token only with the account request, so one without permission to read code is accepted and the next sync fails; and between a worker claiming a sync and marking it nothing shows that it runs, so a second Try again can queue a second sync.

### 7. Connect, Search, Settings and the small pages

- **Delivers:** Connect as three steps that end with what success looks like and a first question to try in the agent; Search with example filters that fill the box when clicked; Settings grouped by purpose; matching sign-in, not-found and error pages.
- **Done when:** the commands copied are the same, character for character, as today for all three clients with and without an API key; the page never claims an agent is connected, because Falkon cannot see that; every Settings action keeps its current confirmation; a refused clipboard says so.
- **Scope:** `features/connect/**`, `features/search/**`, `settings-view.tsx`, `app/account`, `not-found.tsx`, `error.tsx`.
- **Blocked by:** 2. **Tier:** standard. **ui:** yes. **Agent:** claude.

- **Result (2026-12-25): kept.** One fix round for nine review findings. A pattern the search engine refuses gives the same answer as search being down, so the page names both causes. The spec's line that the page address holds the search was wrong: it never did, and it was not added. Left for slice 8: `saveAgentTools` is used only by its tests. Not checked: the instructions inside the three real clients, the tester view in a browser.

### 8. Finish: smoothness, whole-journey check and design record

- **Delivers:** measured smoothness, a full pass from first setup to a cited answer by keyboard only and on a phone size, fixes for what that finds, and `apps/ui/DESIGN.md`, its sidecar and `PRODUCT.md` rewritten from what was built.
- **Done when:** on the production build with the processor slowed 4 times, asking from home, opening a source and changing page each keep 95% of frames within 20 ms with no gap over 100 ms; JavaScript loaded by the Ask page grows by at most 60 KB compressed over the base; the impeccable finish review has no open blocking finding; the full workspace typecheck and tests pass (shared tests without `opsSmoke`).
- **If a smoothness number is missed:** one fix round, starting with the blur and the horizon; if it is still missed, the effect that causes it is simplified and the result is reported.
- **Scope:** fixes anywhere in `apps/ui`, the three documents.
- **Blocked by:** 3, 4, 5, 6, 7. **Tier:** standard. **ui:** yes. **Agent:** claude, reviewed by Astra.

- **Result (2026-12-26): kept.** One fix round for the finish review's six findings, all fixed; the design record was then checked against the code, which led to four more small fixes (a lost answer to a delete or a save is no longer called a failure, a failed first build no longer shows repositories as being read, disabled text no longer fades anywhere, one leftover grey).
- **Measured on the merged branch,** production build, processor slowed 4 times, five runs per flow: 95% of frames within 16.8 ms, at least 98.6% within 20 ms, longest gap 83 ms. Two earlier sets of runs had gaps up to 517 ms while the antivirus was scanning the new build (load 14); the set above was taken at load 4. Ask page JavaScript 546,012 bytes against 488,455 at the base: 57,557 more, limit 61,440.
- **Tests on the merged branch:** UI 392, API 438, backend 128, contracts 28, shared with originality and scripts 396; 38 skipped. `telemetryLogger.test.ts` has a 5 second limit it exceeds when every package is tested at once; it passes alone and nothing here touches it.
- **Known and open:** a follow-up that finishes before a slow first reload can leave the resumed question's heading blank until the page is reloaded; the one-time `Date.now()` development message was never seen again and is unexplained. Not checked: a real engine or code host, a real phone, the instructions inside the three real clients.

## Order

1, then 2, then 3, 4 and 5 side by side, then 6 and 7 side by side, then 8. Two stops for the human: after slices 1 to 3, when the new look and the main journey can be tried in the real app, and at the end.

## Limits

- **The loop decides alone:** wording, spacing, component structure, which tests to change with wording, small fixes inside a slice's scope.
- **It stops and asks:** any engine or contract change, any further dependency, removing something not listed in decision 11, any change to what beta testers can reach, pushing, opening a pull request, merging.
- **Budget:** 3.5 million subagent tokens (raised by the human from 1.6 to 3 million on 2026-12-25 after slices 1 to 3, and to 3.5 million on 2026-12-26 to fix the finish review's findings and write the documents) and 5 hours of wall-clock time. The last eight-slice cycle used 818,000 tokens; this one is doubled because every slice needs visual checks.

## Out of scope

A light theme, answer ratings, model-written suggestions, showing whether an agent is connected, translations, the diagrams in `docs/`, the untracked `site/` landing page, and a trademark search for the new mark.

## Running total

Prototype phase: Astra used 3,862,409 input tokens (3,748,655 of them cached) and 21,404 output tokens.

Slice 1: about 284,000 Claude subagent tokens; Astra's review 902,000 input (816,000 cached) and 2,300 output.

Slice 2: about 340,000 Claude subagent tokens; Astra's review 1,195,000 input (1,097,000 cached) and 2,500 output.

Slice 3: about 636,000 Claude subagent tokens as reported by the app; Astra's review 1,626,000 input (1,516,000 cached) and 3,400 output.

Total after three slices: about 1.26 million of the 1.6 million Claude subagent tokens. The five remaining slices did not fit in what was left. At the stop on 2026-12-25 the human chose to continue with slices 4 to 8 and raised the limit to 3 million.

Slice 5: about 554,000 Claude subagent tokens at most (two builder runs, one verifier); Astra's review 903,000 input (811,000 cached) and 2,200 output.

Slice 4: about 628,000 Claude subagent tokens at most (two builder runs, one verifier); Astra's review 1,053,000 input (958,000 cached) and 2,500 output.

Slice 7: about 461,000 Claude subagent tokens (two builder runs, one verifier); Astra's review 1,523,000 input (1,409,000 cached) and 2,700 output.

Correction: the app reports an agent's whole context each time, so a builder that was sent back for fixes was counted twice above. Counted once per context, slices 1 to 7 before the last two fix rounds come to between 2.3 and 2.6 million, not 3.5 million.

Slice 6: about 333,000 Claude subagent tokens (one builder context, one verifier); Astra's review 807,000 input (719,000 cached) and 2,300 output.

Slice 8: about 735,000 Claude subagent tokens (two builder contexts, one documenter); Astra's finish review 1,816,000 input (1,686,000 cached) and 3,200 output.

Total, counted once per agent context: about 3.47 million of the 3.5 million limit.
