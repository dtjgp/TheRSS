# TheRSS Roadmap

The unified interface is the active roadmap. The [initial release milestones](#initial-release-milestones)
below it are complete or historical. Both lists use M0 to M5; other documents from 2026-12-27 onward
mean the unified interface milestones.

## Unified interface milestones

Approved on 2026-12-27. Steps, acceptance examples and rollback are in section 9 of the
[plan](audits/2026-12-27-unified-ui/PLAN_DRAFT.md). All milestones are complete, and the user accepted
version 0.7.0 on 2027-01-01. Its source has only the unified interface.
`GOALS.md` records the state.

| Milestone | Outcome                                                                              | Exit gate                                                                                                            |
| --------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| M0        | Local baseline, revised documents, design specification and M1 contract              | Independent review and coordinator acceptance                                                                        |
| M1        | 今日 and paper reading behind a development switch                                   | All ten acceptance examples in the [M1 contract](audits/2026-12-27-unified-ui/M1_CONTRACT.md) and the user's trial   |
| M2        | 周报, the complete reading pane, 发现, one search field, vault promotion and sharing | Every M2 function in section 4 of the plan has a test; the user's trial                                              |
| M3        | 资料库 under ADR 0015; notes and analysis for all papers                             | Migration, repetition, conflict and rollback tests; the user's trial                                                 |
| M4        | 统计, 设置, remaining Chinese text, application icon and a test package              | Secret boundary review, package checks; the user's trial                                                             |
| M5-1      | The unified interface becomes the default (version 0.6.0)                            | All gaps in sections 3.3 and 4 of the plan are closed; upgrade, keyboard, Chinese input and VoiceOver acceptance     |
| M5-2      | Old interface code, tests and scripts are removed; old data tables stay              | Nothing of the old interfaces in the source or the packages; version 0.6.0 can still open the data; the user's trial |

## Initial release milestones

### M0 — Foundation

Deliverables:

- product capability;
- engineering rules and goal contract;
- architecture design and ADR;
- requirements traceability;
- security and release boundaries.

Exit gate: documents are mutually consistent and every founding requirement has an implementation/verifier path.

### M1 — Daily discovery loop

Deliverables:

- first-run interest configuration;
- arXiv query/feed adapter;
- GitHub Interest Radar adapter;
- normalization, deduplication, deterministic ranking, and match reasons;
- SQLite persistence and Today UI;
- once-per-local-day startup refresh with last-good-inbox fallback;
- triage states and persisted source health.

Exit gate: fixture-driven critical E2E and >=80% owned-code coverage.

### M2 — Analysis loop

Deliverables:

- provider profile management;
- encrypted secret storage;
- OpenAI-compatible/DeepSeek and Anthropic adapters;
- direct, user-initiated analysis artifact lifecycle;
- MCP server for Codex and Claude Code;
- dedicated Saved shelf plus bounded direct Codex/Claude CLI analysis;
- bounded semantic Discover planning through a configured model, Codex, or Claude, with TheRSS-controlled arXiv/GitHub retrieval and separate session persistence;
- in-app provider/model/prompt-version/source-hash provenance and evidence boundary.
- local Data Analytics with separated Today/Discover result volume and deep-analysis provenance history.
- cancelable Discover execution with per-source progress and plan-preserving failed-source retry;
- reopenable immutable analysis artifacts with source-hash freshness classification;
- bounded Command-F search across local Saved, Discover, and analysis records;
- searchable built-in directory exposing only the 22 sources retained by the dated deployment
  verification; current recorded health is separate, and dormant raw-catalog entries do not enter
  Sources, Today, or Discover.

Exit gate: secret, endpoint, mock-provider, read-only MCP, Discover
plan/isolation/cancellation/retry, analytics aggregation, artifact freshness, and provenance tests
pass.

### M3 — Personal beta

Deliverables:

- local packaged app;
- hot reload and one-command developer setup;
- separately named installed beta (`TheRSS Dev.app`) using the durable TheRSS data directory;
- backup, migration, install/update, and rollback script;
- documented verification and recovery checklist.

Exit gate: package launches, critical smoke passes, and a test update preserves user data.

### M4 — GitHub initial publication

Deliverables:

- CI workflow;
- documented setup and screenshots;
- security/release documentation;
- GitHub repository and verified remote commit.

Exit gate: pushed commit exists remotely and CI reports the required checks.

Status: complete on 2026-08-15. The public repository, matching remote commit, passing initial CI run, and real-remote local update were verified.

### M5 — Discover-centered retrieval

Deliverables:

- Discover as the default and only user-facing acquisition surface;
- exact 22-source selection derived from the retained registry;
- bounded arXiv/GitHub search plus deterministic semantic filtering for browse-only adapters;
- dynamic per-source outcomes and configured-source result-kind persistence;
- removal of Today/Interests navigation and automatic Interest-driven startup refresh while
  retaining historical SQLite data and analytics.

Exit gate: shared/core/storage/renderer tests, full quality gate, Electron E2E, rendered inspection,
and package smoke pass; live source/model execution remains an explicit opt-in verifier.

## Deferred

The 83 dormant `sourceCatalogData.json` entries are triaged in
[SOURCE_CATALOG_BACKLOG.md](SOURCE_CATALOG_BACKLOG.md): they reduce to one RSSHub
adopt-or-drop decision covering 72 entries, plus 11 individually scoped adapters.

- Account login and cross-device synchronization. The experimental Google Drive implementation was withdrawn on 2026-08-16; the current product contains no login or Sync surface.
- Official GitHub Trending HTML adapter.
- Learned recommendations.
- Optional Zotero promotion. Confirmation-gated llm-wiki paper promotion is implemented; broader
  live Topic/Method writer scope remains a separate governance approval.
- Optional FTS5 indexing if the bounded parameterized local search becomes too slow at materially
  larger local volumes.
- Source response caching/cooldown required before background refresh.
- Background helper while the app is closed.
- Signed/notarized public self-updates.
- Mobile and multi-user features.
- Recent searches in local search. Search scopes shipped in PR #99; the unified search field is part
  of M2 and M3.

Closed on 2026-12-27 by the unified interface decision. The windows and interfaces named here no longer exist:

- Record and Settings window frame restoration: both windows are removed
  ([earlier analysis](audits/2026-10-06-appearance-acceptance/REPORT.md)).
- Alignment of the web fallback with the native route: the unified interface replaces both.
