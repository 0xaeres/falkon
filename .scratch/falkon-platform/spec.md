# Falkon platform: from code context engine to context engine suite

Status: **not yet current.** Written 2026-11-09 from a grill with the human. The enterprise spec (`.scratch/falkon-enterprise/spec.md`) stays the current delivery spec until the roadmap timebox ends on **2026-12-14** (D199); this file becomes the current spec that day, and ADR-0001 and `CONTEXT.md` are amended then, not before (D228).

## Goal

By **2027-03-01**, a feature-complete Falkon that runs locally with `docker compose up` and demos, end to end on OpenMRS data, a context engine for mid-size engineering teams on GitHub that use coding agents: an organisation admin sets up Products and invites members; only members reach a Product's intelligence; agents and people ask about code, history, tickets, chat and errors and get checked evidence; and five use cases work on top (expertise and social graph, blast radius and effort, pull request review, error triage, cross-source Ask). No buyers, payments or hosting in this window. The design keeps hosting later a matter of configuration, not a rewrite.

Inspiration: context engines that join code, pull requests, tickets and chat into one graph for agents. Falkon's difference stays what it is today: every claim is checked evidence, and a capability ships only when it beats the engine without it (D8).

## Decisions (grilled 2026-11-09, human)

### Scope and direction

| # | Decision |
|---|---|
| D196 | Target user: engineering teams of about 20 to 200 developers on GitHub who use coding agents over MCP. No buyers or payments are expected in this window; the workflow they need is what gets built. |
| D197 | Exit bar for 2027-03-01: a feature-complete local demo, not users and not a public release. "Feature complete" is defined per use case by D224. |
| D198 | Sourcegraph parity is no longer a goal. Zoekt search and symbol navigation are changed only when an evaluation shows a gap that blocks a use case. |
| D199 | The enterprise roadmap after cycle 19 is finished first, in a hard timebox ending 2026-12-14, in this order: agent tier foundation, vanilla search parity (`search_keywords` and its siblings), `find_code`, Ask loop robustness, `research`, then `explain_change` and `impact`. The aggregation sandbox (enterprise D169) is **dropped**. What is not done by 2026-12-14 is dropped or folded into the use-case phase; `explain_change` and `impact` fold into the blast-radius use case (D220) if they miss the timebox. |
| D200 | Evaluation cost during the timebox: each roadmap item keeps D8 with one Haiku run per arm on the existing datasets, a Sonnet confirmation only when Haiku shows a gap, and at most **$5 of paid model calls per cycle**. This amends enterprise D178 ($5 for the whole roadmap). Every paid run still needs an explicit go-ahead at a gate. |
| D201 | Knowledge graph, two parts. (a) The **entity graph** (people, pull requests, commits, tickets, files, incidents and their links) is built by default from connector data in Postgres (D214). (b) The **SCIP code graph** (compiler-resolved callers, callees, implementations; ADR-0001 sections 5 and 6, slices S6 to S9) gets a **two-week timeboxed spike** that runs in parallel with the roadmap in its own worktree session, stored in Postgres as ADR section 5 designs it, gated by D8 on the existing `o3-impact` dataset. |
| D202 | Enterprise D85 (ArcadeDB for the graph plane) is **reversed**: Postgres is the only store. A graph database is reconsidered only if the SCIP spike or a measured query fails on Postgres. |
| D203 | Architecture: a modular monolith. Two process kinds (`api`, `worker`) over Postgres, Redis, Zoekt and a data disk, scaled by replicas. No microservices, no event bus beyond BullMQ. |
| D204 | License: everything stays Apache-2.0 in this repository. Which features are paid (open core) is decided when hosting returns. Enterprise D86 is closed: a hosted offering is planned later, so no SSPL or BSL dependency may be added. |
| D205 | No deployment work in this window. The demo runs locally on `docker compose up` with the human's own model key. Stretch goal for the buffer weeks only: OpenTofu for an AWS stack (ECS on EC2, RDS Postgres, EBS for clones and shards, ElastiCache) applied against the Floci emulator to check the infrastructure code. The application must not adopt AWS-only services (SQS, DynamoDB, Lambda); self-hosting stays plain compose. |

### Platform: tenancy, identity, access

| # | Decision |
|---|---|
| D206 | Hierarchy: Organisation, then Products, then members. A Product stays the question boundary (`CONTEXT.md`). |
| D207 | Multi-organisation tenancy and Postgres row-level security are built now even though the demo is local, so hosting later is configuration. Every tenant table carries `org_id`; RLS policies read `current_setting('app.org_id')`, set with `SET LOCAL` per request inside a transaction by a Prisma client extension; the raw-SQL provenance code goes through the same wrapper. The application connects as a role without `BYPASSRLS`; migrations and cross-organisation worker work use a separate role, and every worker job carries its `org_id` and sets it. |
| D208 | Roles, fixed: organisation owner, admin, member; Product admin, member. No viewer role and no custom roles. Organisation owners and admins manage every Product; a member sees only the Products they were added to. Enforced twice: a NestJS guard and RLS. |
| D209 | Sign-in through Better Auth, stored in Falkon's own Postgres: GitHub OAuth, email and password, and generic OIDC for self-hosters. No SAML, SCIM or magic links. Invitations are links an admin copies from the UI; sending email is optional. |
| D210 | MCP and API identity: per-user personal access tokens, hashed at rest, revocable, with optional expiry, scoped to the user and one or more Products. MCP checks Product membership on every request. The `none` access policy remains only for a single-user install bound to localhost (today's default). |
| D211 | Upgrade: one default organisation is created; existing Products, Connections, Credentials, Chats and knowledge base data move into it; the first person to sign in through `/setup` becomes its owner. |
| D212 | Audit: an append-only `AuditEvent` table for membership, role, token, connection and Product changes, and for each MCP and Ask call (user, Product, tool, time, **no query text or results**). Kept 90 days; visible to organisation admins. |

### Sources and the entity graph

| # | Decision |
|---|---|
| D213 | Connectors behind one `Source` port (backfill, webhook, normalise), generalising today's `DiscussionSource`: a **GitHub App** (code, pull requests, issues, reviews, webhooks; existing token connections stay for self-hosters), **Jira** (live; the OpenMRS Jira is public), and **Slack** and **Sentry** (real adapters, demoed on recorded fixtures). Linear, Confluence and Notion are deferred. |
| D214 | Data model: the typed pull request tables stay (`Discussion` and its children). New: `Document` for prose items (a Jira ticket, a Slack thread, a Sentry issue) with `org_id`, source, external id, title, body, timestamps, author and the source's access metadata; `Link` for typed edges between any two entities, each with evidence; `Person` and `PersonAlias` to merge a git email, GitHub login and Jira or Slack ids into one person. No per-source tables for Slack, Jira or Sentry. `ProvenanceStore` widens rather than being replaced. |
| D215 | Who sees what: the Product is the boundary. A Product admin chooses which sources a Product includes, and every Product member sees all of them. Each source's own access metadata is stored but not enforced, so per-user permission mirroring can come later without re-ingesting. The UI warns the admin, when adding a private source, that every member of the Product will see it. |
| D216 | Prose retrieval starts as Postgres full-text search. A cross-source question set of about 20 questions (OpenMRS Jira, pull requests and the fixtures, same scorer) is built when the connectors land. Embeddings (enterprise D84) enter only if that set shows full-text search failing, gated by D8. |
| D217 | Webhooks on a laptop: a smee.io relay runs as a `dev` profile container in compose for the GitHub App. Slack and Sentry fixtures are replayed through the same webhook handlers, so signature checks and parsing run for real. Falkon has no webhook receiver today; GitHub pull request sync is a scheduled pull. |
| D218 | Demo data: OpenMRS (public GitHub and public Jira, already pinned in the evaluation corpus), 6 to 10 repositories for the demo, plus recorded Slack and Sentry fixtures shown as demo data in the UI. The full 42-repository corpus stays for evaluations. |

### Use cases

| # | Decision |
|---|---|
| D219 | Expertise and social graph: a TypeScript port of the algorithms in Unblocked's MIT-licensed `engineering-social-graph` (decay-weighted review graph, team detection by community clustering, expertise per code area, bus factor), computed over Falkon's stored pull request, review and commit data with `graphology` and Louvain communities. Their copyright notice is kept in a `THIRD_PARTY_NOTICES` file. Their Python CLI is not run. |
| D220 | Blast radius and effort: the impact recipe, `explain_change` and `impact`, co-change history, owners from D219 and past pull request sizes. |
| D221 | Pull request review: a GitHub App comment with related history, risky areas and suggested reviewers from D219, also available as an MCP tool and a UI page without posting. The demo runs in a demo GitHub organisation holding forks of one or two OpenMRS repositories, where real historical pull requests are replayed as new ones. |
| D222 | Error triage: a Sentry issue, then its stack frames, then the code, recent changes and owner. Cross-source Ask: the existing chat over code, pull requests, Jira and Slack; it serves planning questions from business and squad leads. No dedicated planning or insight features. |
| D223 | Surfaces: MCP tools first, plus one UI page per use case (expertise with a force graph, blast radius, pull request review preview, triage, and the existing chat). |
| D224 | A use case is feature complete when (1) a scripted demo scenario on the OpenMRS demo data passes end to end as an automated test (fake model in CI, plus one recorded real-model run), (2) where it retrieves (Ask, triage, blast radius), it passes D8 on its question set, and (3) organisation isolation tests cover its new paths. |

### Schedule and documents

| # | Decision |
|---|---|
| D225 | Weeks 1 to 5 (to 2026-12-14): roadmap (D199), with the SCIP spike (D201) in parallel. Weeks 6 to 8: platform (D206 to D212). Weeks 9 to 11: sources, entity graph, person merge, cross-source question set (D213 to D218). Weeks 12 to 14: use cases (D219 to D224). Weeks 15 and 16 (to 2027-03-01): demo script, self-host documentation, polish, buffer, and the D205 stretch. Platform comes before sources because tenancy touches every table. |
| D226 | Work stays in agent-loop cycles, one slice at a time against the current spec. Platform work (identity, roles, connectors) is gated by security and isolation tests, not paid recall runs; D8 applies to retrieval and answer quality. |
| D227 | Order of use cases inside weeks 12 to 14: expertise, then blast radius, then pull request review, then error triage, then cross-source Ask, because the later ones reuse the earlier ones. |
| D228 | On 2026-12-14 this file becomes the current spec (`AGENTS.md` updated), and ADR-0001 is amended in place: the non-goals for users, organisations, OAuth, GitHub Apps, other hosts and embeddings are rewritten to match D206 to D216; 4.1 records D202; 4.4 records D203 to D205; 4.5 gains identity and tenancy. `CONTEXT.md` gains Organisation, Member, Document, Link and Person when they ship (`docs/agents/domain.md`). |

## Open

- Whether Railway, Render, Supabase or another platform hosts Falkon later: deferred with D205; when it returns, note that a Railway volume attaches to one service, so the hosted core would run api, worker and Zoekt in one container.
- The paid feature split (D204).
