# TheRSS Product Capability

This document describes version 0.7.0, which is not published. It has one interface. The interfaces of earlier
versions are not in the source or in the packages. To use one again, go back to an earlier version: the
application that the installation kept, or the published version 0.5.0
([steps](docs/LOCAL_UPDATE.md#退回上一个版本)). `GOALS.md` records the state of the milestones.

## Unified interface

TheRSS is one window for reading daily and weekly research reports, searching research sources, and keeping
a personal library. Its texts are Chinese by default or English. Decisions, stages and visual rules are in
[ADR 0014](docs/decisions/0014-single-web-interface.md),
[ADR 0015](docs/decisions/0015-library-identity-and-merge.md) and the
[unified interface specification](docs/UNIFIED_UI_SPEC.md). The
[approved plan](docs/audits/2026-12-27-unified-ui/PLAN_DRAFT.md) maps every function of the earlier
interfaces to its new place.

| Surface           | Content                                                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 今日 (first page) | Daily report editions with date, scan outcome, relevance and unread filters, and the complete report                                                           |
| 周报              | Weekly report editions with links to related daily editions                                                                                                    |
| 发现              | Explicit multi-source search with plan, progress, cancellation, retry and per-source outcomes                                                                  |
| 资料库            | Saved, to-read, analyzed and dismissed items and projects from all sources and dates, with paging; type filters are all, papers, code and models, and articles |
| 统计              | Local result and analysis counts; counts of the Today page of earlier versions are labeled as historical data                                                  |
| Reading pane      | Opens every paper on the right with four tabs: 阅读, 关联, 摘记, 分析                                                                                          |
| Search field      | One field in the top bar for local records                                                                                                                     |
| 设置              | Sources, reading material, analysis, connections and appearance, in the same window                                                                            |

The unified interface can also refresh one source. This never changes an item that is saved or
analyzed. The switch for MCP, analyses without a model and two more kinds of analysis are not offered
(decisions J1, J3 and J5).

Rules:

- The language is a setting and does not follow the system. A new analysis is written in the language of the
  interface; earlier analyses are neither translated nor repeated.
- One copy of the application runs for each data folder. A second start shows the window of the first.
- On first use, 今日 only explains how to choose a report folder. TheRSS reads no report file until the
  user selects or confirms a folder.
- To-read contains only items that the user adds. Unread is a separate reading state.
- A tab that cannot be used for a paper says why.
- Sources keep the existing five presentation groups. A source switch changes the default selection
  for new searches; it is not a network switch.
- Evidence, confirmation, privacy and secret rules in this document apply without change. Vault
  writes still need a preview and a system confirmation.
- There is one window. Records and settings have no windows of their own, and records cannot be dragged to
  other applications. Sharing remains.
- The data tables of earlier versions stay. Version 0.7.0 does not change the schema, so version 0.6.0 can open
  the same data.
- There is no filter of sources by level or research direction, and no separate list of the last 50
  analyses. 资料库 → 已分析 and the records in the tab 分析 replace the list.

## Capability (current)

TheRSS enables a single research user to save an optional Personal Prompt, express a research
question in natural language, ask a configured model, Codex, or Claude Code to expand that context
into an inspectable plan, and search exactly 22 retained research sources that passed the dated
deployment-verification gate through one Discover
workflow. arXiv and GitHub execute bounded
source-specific queries; the 19 fixed RSS/HTML/JSON routes and Hugging Face return bounded recent
records that TheRSS filters and ranks locally against the same transient plan. Every result retains
typed provenance and an independent source outcome. Deeper item analysis retains model/tool
provenance without copying secrets.

## User promise

- One explicit Discover search instead of separate paper, repository, feed, and model-hub routines.
- Every item shows its source, publication/update time, match reasons, and current processing state.
- Analysis is user initiated and records model/tool provenance. Typed paper records use a
  provisional, abstract-bounded adaptation of llm-wiki's L1 paper template and never present it as
  a verified full-paper deep read.
- Eligible arXiv papers expose a separate, confirmation-gated llm-wiki promotion. Its preview shows
  the live vault, L1/L2 route, verified PDF facts, evidence boundary, and exact intended paths before
  Electron main may write anything.
- Eligible non-paper items (GitHub repositories, Hugging Face models/datasets, and research articles)
  expose a separate, confirmation-gated llm-wiki Inbox capture (`Inbox/TheRSS_*.md`). Its preview
  verifies the `therss-inbox-capture` governance scope in `Automation_Runtime_Scopes.json`, shows
  exact intended paths and a `metadata-only` evidence boundary, and writes only after native OS
  confirmation under an active `automation_runtime.py` lease.
- The reading pane shows the last checked llm-wiki membership state from bounded local paper metadata, and
  the lists of 发现 and 资料库 can be filtered by it. Membership distinguishes record-only, linked note, missing note, ambiguous identity,
  unavailable and no matching record. Recheck refreshes the observation, and a confirmed promotion
  write rechecks the open paper. Open in Obsidian resolves
  and validates the existing note or paper record again in main. No note-body indexing or vault
  write is part of this read-only handoff.
- Semantic expansion search exposes the executed terms and per-source outcome instead of presenting opaque model answers as search evidence.
- A bounded Personal Prompt can supply stable research fields, evidence preferences, and exclusions
  without replacing the explicit question for each Discover run.
- All operational state remains local; the current release exposes no account-login or synchronization surface.

## Fixed constraints

- Single-user and local-first for the initial release.
- arXiv abstracts, feed/article text, repository/model/dataset/post metadata, and model output are discovery/derived evidence.
- No plaintext API key is committed, logged, exported to llm-wiki, returned to the renderer/MCP, or stored in SQLite. Only OS-backed encrypted ciphertext may be persisted.
- External HTML and feed data are untrusted and must be parsed, bounded, and sanitized.
- The current Discover intent, selected sources, expanded terms, and ranking reasons are inspectable.
- Personal Prompt text stays in local SQLite and is sent only to the selected planner after an
  explicit Discover action. Source adapters receive only the validated generated plan, but its
  search terms can reflect the personal context. Saving an empty prompt disables it.
- Agent writes and external exports require explicit confirmation.
- Account login and cross-device synchronization are deferred until the user explicitly reopens that product decision.
- The initial release must not depend on a paid Apple Developer Program membership.

## Current surfaces

1. **今日** — the first page. It shows one daily report edition from the folder that the user selected, with its
   date, scan outcome and counts, filters for relevance and unread papers, and the complete report. An
   edition without papers, a missing or unreadable edition and a failed read each have their own
   explanation; an unavailable announcement is not presented as an absence of relevant papers.
2. **周报** — weekly report editions, with links to the related daily editions and a way back. An entry can
   name its daily edition by date. Otherwise the page infers it only when exactly one daily edition in the
   review window lists the paper.
3. **发现** — the semantic expansion search through the configured model provider, Codex CLI or Claude Code.
   - The user can search any subset of the 22 sources. A new search starts from the stored default; a change
     for one search never changes the default. Search always needs an explicit action.
   - During a run the page shows the stage and the number of completed sources. A run can be canceled
     without waiting for a hanging source. A retry covers only failed, partial or canceled sources, uses the
     stored plan and does not call the planner again.
   - The stored results can be filtered by type, time and `llm-wiki` state and sorted by relevance or date
     without running the model or the adapters again. The plan and the outcome of each source stay
     inspectable. When the question differs from the last search, the page says so.
4. **资料库** — one row for each work from all sources and dates, in the tabs 待读, 收藏, 已分析 and 已忽略, with
   filters for type and `llm-wiki` state, paging, projects and undo. An explicit update can adopt a newer
   local search result for a saved item. It makes no network or model call, keeps the saved time and all
   analyses, and marks an analysis of changed content as out of date.
5. **统计** — searches, returned records and stored analyses for 7, 30 or 90 local calendar days, as a chart and
   as a table with the same values. Returned records include repeated searches and are not unique papers.
   The counts of the Today page of earlier versions are separate and never added.
6. **Reading pane** — opens every paper on the right with four tabs. 阅读 has the abstract, the report text and the
   paper information. 关联 has the editions that contain the paper and its relations, each with its evidence.
   摘记 has the notes of the user. 分析 starts an analysis and shows earlier ones with their provenance; an
   analysis whose source changed is labeled and never rewritten.
7. **Search field** — ⌘F or ⌘K searches daily papers, saved items, search results, notes, projects and
   analyses in local SQLite, without a model, an embedding, telemetry or a network request. All scopes
   together show up to 5 rows for each group, and one scope up to 50. The list says when more records match.
8. **设置** — five tabs in the same window:
   - 信息源: the 22 sources in five groups with the latest recorded outcome, its time and its reason, the
     default sources of new searches, and the refresh of one source. Opening a source shows local content of
     the last 30 days. Recorded status is separate from stored content.
   - 阅读资料: the report folder, the format, and daily, weekly and note reading. TheRSS reads nothing before the
     user selects or confirms a folder, and never changes the files. In automatic mode it prefers versioned
     JSON, uses Markdown only when that date has no JSON, and stops at a malformed JSON file.
   - 分析: the Personal Prompt (研究背景), the default runner, and one model service. A saved key can be replaced
     or cleared and is never shown again. A connection test uses the saved settings and returns a classified
     result.
   - 连接: the `llm-wiki` folder with the order environment, chosen folder, default; its read-only check; the
     handoff to Obsidian; and the description of MCP.
   - 外观: theme and language. The zoom is in the menu.

Report and note text is rendered as declarative elements from a bounded document model. Source scripts never
execute, and links in report text do not become navigable. Report reading is isolated for each report source.
A report never starts a model, a schedule or a vault write.

Source weighting, background refresh, and in-app update controls remain later surfaces. The interest
profiles, daily-inbox records and Today counts of earlier versions remain stored, but no page edits them and
nothing starts from them at launch. 今日 shows report editions; it does not restore that inbox.

## Lifecycle

`new -> matched -> ranked -> viewed -> saved | dismissed | analysis_requested -> analyzed`

Paper promotion remains a separate branch:

`eligible_arxiv_paper -> preview_ready -> confirmed -> completed | partial | blocked | no-change | no-source | failed`

Non-paper Inbox capture remains a separate governed branch:

`eligible_non_paper_item -> preview_ready -> confirmed -> completed | partial | blocked | skipped`

## Non-goals for the initial release

- Replacing Zotero or Obsidian.
- Multi-user accounts, cloud sync, or social recommendations.
- Autonomous scientific claim generation.
- A general-purpose news reader.
- Mobile clients.
- Opaque vector-only ranking.
- Production-grade unsigned macOS self-replacement updates.

## Initial success metrics

- The complete path from question to plan, results and library works using deterministic fixtures and live opt-in sources.
- Every displayed item has a stable source identifier and at least one visible match reason.
- Duplicate URLs or sufficiently specific titles do not appear twice across active sources in the same inbox.
- A missing or failing configured model provider does not erase prior Discover sessions or library data; detected local Codex/Claude runners remain explicit alternatives.
- Discover rejects invalid model-generated plans before any source request, distinguishes complete,
  partial, empty, failed, and canceled outcomes per selected source, and never silently treats a
  browse-only source's unrelated recent records as semantic matches. Retrying a partial run reuses
  its validated plan and never reruns a successful source.
- Personal Prompt input is length/control-character validated at IPC and persistence boundaries;
  the composed planner input is versioned and hashed, and historical provenance records only
  whether personalization was applied. The persisted generated plan remains inspectable derived
  evidence and can reflect terms from the profile.
- 统计 keeps the returned records of searches separate from the counts of the earlier Today page and counts
  analyses only from stored artifacts. Historical analyses stay immutable, and a changed source is labeled.
- The local search is parameterized, bounded and limited to this computer. It never calls a source adapter,
  a model provider or a local agent, and it reports more matches only when they exist.
- 设置 → 信息源 and 发现 expose exactly 22 unique retained HTTPS sources
  (A=7, B=15, C=0) that passed the dated deployment-verification gate; current recorded health and
  observation time remain separate, and deferred catalog entries are absent from the product surface.
- No live external service is required for automated tests.
- Deterministic Electron fixtures verify preview, cancellation, confirmation, and terminal receipt
  without touching the real llm-wiki vault. A live promotion always requires an in-app confirmation.
- Release gates meet or exceed 80% line, statement, branch, and function coverage for owned code.

## Open product decisions

- Whether a user should be able to save a Discover question as an optional recurring radar.
- Whether the first user interface is a standalone desktop shell only or also exposes an Obsidian companion view.
- Whether repository trend scoring should include social velocity signals that require authenticated GitHub requests.

## Implementation status

The `v0.5.0` unsigned pre-release (<https://github.com/dtjgp/TheRSS/releases/tag/v0.5.0>) builds on
the `v0.4.0` baseline with Electron 45.3.0, `semantic-discover-v3` ranking and time-range/sort
controls, list-level `llm-wiki` badges/filters, Settings Knowledge Base vault configuration and
diagnostics, Daily Papers JSON v1 contract ingestion with Markdown fallback, confirmation-gated
non-paper Inbox capture (`P1-3`), and structural hotspot modularization. Current delivery evidence
and next steps are tracked in `GOALS.md` and `docs/audits/2026-11-27-v0.5.0-prerelease/REPORT.md`.

The source of version 0.7.0 follows that release and is not published. Version 0.6.0 added the report reader,
the unified interface, its language setting, the library and a safer first upgrade. Version 0.7.0 removes the
earlier interfaces; its data tables are those of 0.6.0. The separate test package `TheRSS Test.app` has its own
data. `GOALS.md` records milestone status, and the
[M5 report](docs/audits/2026-12-27-unified-ui/M5_REPORT.md) has the evidence and the known limits.
