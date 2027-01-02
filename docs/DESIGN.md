# TheRSS Initial Design

## Status

Accepted for initial implementation on 2026-08-15. This document describes version 0.7.0, which has one
interface. [ADR 0014](decisions/0014-single-web-interface.md) owns the decision, the
[unified interface specification](UNIFIED_UI_SPEC.md) owns the visual and interaction values, and
[ADR 0015](decisions/0015-library-identity-and-merge.md) owns the library data rules.

## Context

Research discovery is fragmented across arXiv queries, GitHub search, fixed research feeds, model
hubs, and ad hoc model conversations. TheRSS provides one explicit, explainable Discover workflow
while leaving durable literature/knowledge ownership to specialized tools.

## Goals

- Expand one natural-language research intent into bounded, inspectable retrieval terms.
- Optionally tailor expansion with one locally stored, bounded Personal Prompt while keeping the
  current question primary and explicit.
- Query arXiv and GitHub with source-specific terms from that transient plan.
- Fetch 19 fixed, code-owned RSS/Atom/HTML routes plus Hugging Face models, datasets, and papers.
- Filter and rank bounded recent records from browse-only sources against the same transient plan.
- Normalize all selected sources into one explainable Discover session with independent outcomes.
- Preserve triage state and analysis provenance locally.
- Allow user-configured model analysis and one shared agent interface.
- Keep saved, to-read, analyzed and dismissed items, notes and projects from all sources in one library.
- Allow direct, user-initiated analysis through a locally authenticated Codex or Claude CLI.
- Execute natural-language research intents through a configured model or bounded local agent, then
  run the validated plan through TheRSS source adapters without model-controlled browsing.
- Show local Discover result volume, the historical volume of the earlier Today page, and
  stored analyses without introducing telemetry.
- Expose only the 22 sources that passed the dated retrieval gate, with explicit priority, full
  research-area labels, provenance, and separately timestamped current health.
- Make personal development updates fast without requiring paid Apple signing.

## Non-goals

See `PRODUCT.md`. In particular: no general news reader, cloud account system, autonomous scientific claims, or Obsidian/Zotero replacement.

## Chosen stack

| Layer           | Choice                                | Rationale                                                                                |
| --------------- | ------------------------------------- | ---------------------------------------------------------------------------------------- |
| Desktop         | Electron                              | Mature local Node integration, packaging, MCP process support, and rapid renderer reload |
| UI              | React unified interface (ADR 0014)    | One set of components, two languages, and no second interface                            |
| Storage         | SQLite                                | Local durability, transactions, explainable queries, no server                           |
| Validation      | Zod                                   | Runtime validation at external and IPC boundaries                                        |
| Tests           | Vitest + Testing Library + Playwright | Unit, integration, renderer, and critical desktop flow coverage                          |
| Agent interface | MCP over stdio                        | One tool contract consumable by Codex and Claude Code                                    |
| Packaging       | Electron Builder/compatible packaging | Local `.app` builds now; signed updater path later                                       |

## Alternatives considered

### Tauri

Smaller binaries and strong isolation are attractive, but Rust/JavaScript bridging, SQLite/plugin choices, and spawning agent tooling increase initial complexity. Rejected for the initial release; the domain packages should remain portable enough to revisit.

### Obsidian-only plugin

Excellent future companion surface, but background discovery, independent daily use, packaging of the core, and direct agent/model integration are clearer in a standalone app. Rejected as the only initial surface.

### Web/PWA

Simpler distribution but weaker local process, secret storage, MCP, filesystem, and offline integration. Rejected.

## System decomposition

```text
Unified React renderer (one window) → typed preload IPC -------+
System menu, folder pickers, confirmations → Electron main ----+
                                                               |
                            Validated window application API --+
                                              |
                            Electron main/application services
       |
       +-- Discover planner / orchestrator
       +-- Ranking service
       +-- Analysis service
       +-- Local analytics aggregation
       +-- Diagnostics/update service (later)
       |
       +-- SQLite repositories
       +-- Encrypted secret store
       +-- arXiv adapter
       +-- GitHub radar adapter
       +-- fixed RSS/Atom and HTML adapters
       +-- Hugging Face API adapter
       +-- Model provider adapters
       +-- MCP server / agent request queue
```

### Interface layer

- Application services, SQLite repositories, source adapters and vault services do not depend on the
  interface.
- Electron main always opens `unified.html`. No variable, argument or preference file selects another page.
- The preload offers a fixed list of members, and a test compares it with the real one.
- The renderer has one copy module for each language.
- Untrusted text is rendered as declarative elements. Source scripts never execute.
- Secrets follow the one-way submission boundary in ADR 0014 and are never read back.
- `native/fsat/` is the only native module of the project. It reads report files safely and is not part of
  the interface.

### Start of the application

`src/main/defaultStart.ts` decides before the database is open ([M5 contract](audits/2026-12-27-unified-ui/M5_CONTRACT.md),
section 7):

- The first rule that fits decides, and an incomplete start never tries the next rule. The test package, a
  desktop test and the isolated trial each need their complete marks.
- The default package uses only its own data folder. The folder, the database and the files beside it must
  belong to the user and must not be links.
- A start from the source without marks shows only a notice page. It opens no database and writes nothing.
- There is one lock for each data folder. A second start shows the window of the first. The read-only MCP process is not affected.
- A failed start explains itself in Chinese and English. It promises unchanged data only before the database
  is open.

### Settings, closing and the test package of the unified interface

- **Preferences.** `unified-ui.json` in the data folder has the theme, the language, the zoom and the default runner. It is written completely to a new file, which then replaces the old
  one, with the mode 0600. A damaged file gives the default values. Business data stays in SQLite.
- **Handlers.** Settings, statistics and the model service have typed channels under `therss.unified`. Replies have
  fixed codes and field names, never the text of an error. Each handler checks the sender again.
- **Refresh of one source.** Electron main accepts it only together with an available library. The check of
  kept items and the write are in one transaction of the library. A kept item is saved, was saved before it
  was dismissed, or has an analysis (`src/core/storage/keptItems.ts`); its complete row stays unchanged. For
  each version that it writes, the same transaction stores the time of the refresh and the hash of the
  content (`library_item.obtained_at`, `obtained_hash`). The score of a refreshed item does not use the interest
  profile of earlier versions. GitHub has no refresh of its own.
- **When a result was obtained.** A search stores the time at which it asked each source in
  `discover_session.provenance_json` (`obtainedAt`). A retry keeps the earlier time of a source that it does
  not ask. A session of an earlier version has no such time, and nobody estimates it. An earlier version of the
  application ignores the field.
- **Update of a saved item.** One function (`findUpdate` in `src/core/storage/savedSourceUpdateStore.ts`)
  serves the offer and the confirmation. The result must be later than the exact time of
  the saved content, its `last_seen_at`, and every search result with the same content. A record that could
  change the answer but cannot be read stops the update. The rules are in section 9.5 of the
  [M3 contract](audits/2026-12-27-unified-ui/M3_CONTRACT.md).
- **Leaving.** Closing a window and quitting share one decision. The page answers with three true or false
  values. The question and the check together take at most two seconds; a page that does not answer cannot
  keep the window open. After the decision, normal work has at most 20 seconds to end. A confirmed write to
  the wiki has no limit, and the database closes only after its final receipt. An operation of a closed
  window asks `stillWanted()` before its transaction and then writes nothing.
- **System texts.** The menus and the dialogs of the system use one set of `SystemTexts` for each language and
  follow the saved language.
- **Test package.** `TheRSS Test.app` has its own identity
  (`dev.dtjgp.therss.unified-test`), data folder and keychain entry. Three signs show a test package: the bundle
  identifier, the name in the package and the mark `therssPackage`. When one of them is present, all of them, the
  environment and the folders must agree, or the application ends before it reads or writes any business
  data. It takes the lock for a single instance before it creates the database. It starts empty and cannot
  write to the wiki. The default package has none of the signs.

## Source strategy

### arXiv

- Use `export.arxiv.org/api/query` Atom results.
- Build queries from explicit category and keyword settings.
- Discover sends transient plan categories and keywords to arXiv. The Sources desk uses a separate
  bounded `submittedDate` day-range query, with three-second request spacing and fallback to an
  earlier UTC submission day. This sample does not establish announcement coverage. 今日 reads the daily
  reports of the selected folder as a separate local source.
- Sort by submitted or updated date descending.
- The initial client sends one bounded query on an explicit search or refresh, never at launch; cross-request caching/cooldown remains required before background refresh.
- Retain arXiv ID/version, title, authors, abstract, categories, published/updated timestamps, and abstract URL. DOI/journal reference and PDF URL enrichment are deferred.
- Never claim the abstract verifies full-paper methods or results.

Official reference: <https://info.arxiv.org/help/api/user-manual.html>

### GitHub Interest Radar

GitHub does not expose a stable official API for the website's Trending ranking. The initial version therefore implements an explicitly named Interest Radar using official repository search:

- keyword matches in name, description, topics, and optionally README metadata;
- `topic`, `language`, `created`, `pushed`, `stars`, `archived:false`, and `fork:false` qualifiers;
- unauthenticated public search in the initial UI; the core adapter accepts an optional token, but credential settings are deferred;
- visible scoring inputs: interest match, recency, stars, and activity;
- no claim that the result reproduces GitHub Trending.

Official references:

- <https://docs.github.com/en/search-github/searching-on-github/searching-for-repositories>
- <https://docs.github.com/en/rest/search/search>

### Built-in source catalog

The raw source catalog is immutable, versioned application metadata under `src/shared`. It holds 32 entries: 22 active ones and 10 that need an adapter. An immutable 22-ID allowlist is the only catalog exported to the current product. Because catalog membership is not mutable operational state, it does not require a SQLite table or mutation IPC.

Every entry has a unique stable ID, priority, research axes, role, official URL, provenance, relevance reason, and one acquisition state:

- `active`: an executable TheRSS Today adapter exists; the exposed allowlist contains 22 sources;
- `rsshub_candidate`: no entry has this state now; [ADR 0009](decisions/0009-no-rsshub-expansion.md) removed the 72 entries that had it;
- `adapter_required`: an official source that requires a new dedicated integration.

The page 设置 → 信息源 and the source picker of 发现 use only the same 22 retained sources, but neither can
start arbitrary network requests. Deferred records have no Pending surface and are not accepted by
Discover or source-only refresh. Source detail exposes bounded adapter errors rather than
presenting failed refreshes as empty content. Arbitrary user-entered feeds remain out of scope.

Four sources require explicit normalizers beyond the generic feed path:

- NBER reads its official new-working-paper RSS and enriches each fixed-origin paper with official
  publication-date metadata.
- McKinsey uses the official Insights RSS directly.
- Nikkei Asia reads the official RSS and enriches fixed-origin articles with page date metadata.
- NCPSD retries the official desktop endpoint, then a fixed mobile fallback, and parses only the
  latest-literature list into bounded paper metadata without executing page JavaScript.

## Ranking contract

Ranking must work without an LLM. A versioned deterministic score combines:

- explicit category/topic/language match;
- keyword matches by field;
- exclusion penalties;
- recency;
- source-specific signals such as repository stars/activity;
- explicit user feedback from saved/dismissed items only after a later design review.

Every ranked item stores a list of `MatchReason` records so the UI can explain its position. Model reranking is optional and never overwrites the deterministic score.

## Semantic Discover contract

Discover is the primary explicit search surface. A configured model provider, Codex CLI, or Claude
Code receives the bounded natural-language intent plus the optional Personal Prompt and returns a
strict `discover-plan-v1` JSON object. The plan is schema-validated for bounded arXiv category
syntax, keywords, exclusions,
GitHub topics/languages, and query-count limits before any network request. The source selection is
separate validated user input. The model/agent does not browse, call tools, read project files, or
execute source requests.

The optional Personal Prompt is a singleton local setting (maximum 4,000 characters). A non-empty
saved value is included only in the selected model/Codex/Claude planning prompt; saving an empty
value disables it. The planner labels it as untrusted profile data, may use it only to tailor
terminology, priorities, and exclusions, and forbids it from changing selected sources, the JSON
contract, tool/file access, or evidence status. Source adapters receive only the validated generated
plan rather than direct access to the saved setting; the plan's search terms may reflect personal
context. Discover shows whether context is currently active, and each session provenance records
whether it was applied without automatically duplicating the saved prompt text.

The Discover orchestrator can run the accepted plan through any subset of the 22 retained source
adapters. arXiv and GitHub perform fixed-host parameterized queries. The other sources fetch only
their adapter-defined bounded recent batch; TheRSS then requires a deterministic semantic match
from the transient plan before including a record, so recency or popularity alone never turns an
unrelated feed entry into a Discover result. The orchestrator deduplicates and ranks returned
metadata, limits concurrency and the total result snapshot, and records `healthy`, `no_results`, or
`failed` per selected source while leaving unselected sources `not_searched`. The session status is
`completed`, `partial`, `no_results`, or `failed`. The renderer can filter the persisted snapshot by
record kind without rerunning the model or adapters. Saving a result adds it to the library; no
implicit daily inbox write occurs.

The renderer keeps the 22-source selector collapsed by default and reports the exact selected
count. While a bounded run is pending it shows an indeterminate phase rather than a fabricated
percentage. Ranked records are the first post-search content; the validated plan, provenance, and
per-source outcomes remain available in a collapsed details inspector.

## Statistics contract

统计 is a read-only local page. `src/core/storage/statisticsRepository.ts` reads all numbers from one state of the
database for 7, 30 or 90 local calendar days: searches, returned records and stored analyses. The counts of the
Today page of earlier versions are labeled as historical data and never added to them. That page is not 今日,
which shows daily report editions.

Returned records are not unique papers: a repeated search counts the same source record again. Stored Discover
sessions are countable directly. Analysis counts derive only from `AnalysisArtifact`. Older history that was not
stored is never inferred.

The renderer receives one typed aggregate through preload IPC. It has no direct SQLite access, analytics SDK,
remote telemetry endpoint, or secret-bearing fields.

## Data model

Initial persisted entities:

- `InterestProfile`
- `DiscoveryItem`
- `SourceRun`
- `SourceSearchEvent` (append-only terminal Today result volume from the analytics release onward)
- `ModelProvider` (metadata plus OS-encrypted credential ciphertext)
- `AnalysisArtifact`
- `DiscoverSession`, `DiscoverSourceRun`, and `DiscoverResult`
- `DiscoverPersonalizationSettings` (one optional local Personal Prompt)

`InterestProfile` and `SourceSearchEvent` hold data of earlier versions. Nothing writes them any more.

Stable item IDs are derived from source identity. Every model analysis stores a SHA-256 hash of the exact discovery fields included in its prompt; automatic stale-analysis labeling is deferred.

## Agent contract

Read-only tools enabled by default:

- `list_today_items`
- `get_item`
- `get_analysis_context`

The initial server intentionally exposes no write tools. Confirmation-gated analysis submission, triage changes, and knowledge-system exports require a later design review.

The in-app local-agent path is separate from MCP. It creates a fresh bounded non-interactive Codex or Claude process for one discovery item, provides only the discovery prompt over stdin, and persists the returned artifact. It never attaches to an existing conversation or grants the renderer process access.

MCP support is documented by both Codex and Claude Code:

- <https://developers.openai.com/codex/mcp/>
- <https://docs.anthropic.com/en/docs/mcp>

## Model-provider contract

Initial protocols:

- OpenAI-compatible (including DeepSeek-compatible base URL/model selection)
- Anthropic-compatible

Provider metadata and encrypted credential ciphertext are stored in SQLite; plaintext encryption/decryption occurs only in Electron main through the OS-backed secret service. Analysis artifacts store provider profile ID/name, model, prompt version, source-snapshot hash, content, timestamp, and token usage internally. Stale state and request status are deferred.

The page saves, tests and clears the model service through `unified.saveProvider`, `testProvider` and
`clearProviderKey`. `testProvider` takes no input and tests what is stored. Its result distinguishes success,
authentication rejection, DNS failure, missing model or route, timeout, protocol mismatch and other network
failures without the key or the untrusted body of the response. The replies have fixed codes and field names
only. A failure before the database write is `not-saved`; a later one is `unknown`, and the page then reads the
stored service again. A stored key is replaced by saving a new one, or cleared by a separate action.

Analysis prompt selection follows normalized item kind. `paper` records use the versioned
`llm-wiki-paper-l1-v3` contract in Chinese or `llm-wiki-paper-l1-v3-en` in English; every other kind
uses `discovery-analysis-v2` or `discovery-analysis-v2-en`. The language is the saved one at
the moment when Electron main receives the request. The paper contract is a packaged adaptation of the live
llm-wiki `Paper_Note_L1` structure, not runtime vault access. Because the input remains discovery
metadata, the output must state `abstract-only / provisional`, retain `[TBD]` for unavailable facts,
and must not be described as a verified full-paper L1 deep read. Analysis remains user initiated.
A search result that is not saved can be analyzed as well; it is stored as `viewed`, so that the artifact
has an owner, without changing its star.

## Confirmation-gated llm-wiki promotion

The paper-specific Analyze action above remains abstract-bounded and SQLite-owned. An eligible
`source === "arxiv" && kind === "paper"` record may separately enter `llm-wiki-promotion-v2` (stored
`v1` receipts remain valid) from
the reading pane. A search result supplies a bounded session ID so Electron main can materialize the
persisted source record before promotion; the renderer never supplies paper metadata or a vault
path.

Preparation resolves the configured vault root in Electron main, reads the live AGENTS/schema,
paper-ingest SOP, write-governance contract, runtime scope map, L1/L2 templates, and governed
indexes, then downloads and verifies the official arXiv PDF. `%PDF` magic, byte size, page count,
and SHA-256 must pass before analysis. Codex receives bounded extracted PDF text and live template
snapshots as untrusted content in an isolated temporary directory. It runs ephemerally with a
read-only sandbox and shell tooling disabled, returning only a strict L1/L2 note bundle. It never
writes the live vault.

The preview token is opaque, single-use, expires after 30 minutes, and binds the persisted source
hash plus live contract hash. Confirmation reloads the discovery row, reacquires/revalidates the
live contract, requires a sender-bound native confirmation, and obtains the cooperative
`therss-paper-promotion` writer lease. Electron main then applies only the validated PDF,
same-basename sidecar, one canonical L1/L2 note, 1–4 selected existing Topic/Method backlinks,
paper/root indexes, log, and audit record. Path traversal, symlinked ancestor chains, target
collisions, source/contract drift, malformed note bundles, and lease conflicts fail closed. New files
and exact mutable-file snapshots are rolled back on write/verifier failure; any unproven remainder is
reported as `partial` rather than success.

SQLite stores an append-only running/terminal receipt ledger with source/contract hashes, status,
evidence tier, exact relative paths, blockers, and timestamps. It stores no PDF text, note content,
Codex stderr, prompt, secret, or absolute vault path. MCP remains read-only; promotion is available
only through the explicit desktop UI. The current live runtime registration does not yet authorize
the required broad `Topics`/`Methods` lock scopes; live execution remains blocked until the vault
owner explicitly approves that persistent scope expansion.

Discover sessions persist the exact validated plan, runner/provider/model, prompt version, prompt-input hash, timestamps, per-source outcomes, and result snapshots. Generated plan text remains derived evidence; only validated fields reach source adapters.

## Security and privacy

- Context isolation enabled; Node integration disabled in renderer.
- No remote HTML execution.
- Fixed, credential-free HTTPS endpoints for HTTP source adapters; Hugging Face and GitHub tokens remain optional main-process environment inputs.
- Custom model endpoints validated by scheme/host rules.
- Network requests use explicit timeouts, response-size bounds, and safe redirects.
- SQL is parameterized.
- Secrets are never returned through ordinary read APIs.
- Personal Prompt text is not a credential: it is stored as bounded local operational data, never
  logged, and sent in full only to the selected planner after an explicit Discover action. Source
  sites receive the generated search terms, which may reflect that context; the UI therefore warns
  against entering secrets or confidential unpublished details.
- The initial MCP surface is structurally read-only and opens SQLite in read-only mode.

## Failure and recovery

- The refresh of a source records `healthy`, `no_results`, `partial` or `failed`, so the outcomes remain
  distinguishable. A failed refresh keeps the last verified content and states the reason.
- Nothing is refreshed or searched at launch.
- Database migrations are transactional and backed up before packaged-app upgrades.
- Model/agent failure does not block deterministic discovery.

## Update channels

1. **Development** — Vite/Electron hot reload; no app reinstall.
2. **Personal beta** — one command builds and replaces a separately identified `TheRSS Dev.app`, with database backup and smoke check.
3. **Public stable** — later Developer ID signing/notarization and same-identity updater verification.

Electron requires a signed macOS application for automatic updates: <https://www.electronjs.org/docs/latest/api/auto-updater/>

## Test strategy

- Unit: query construction, parsing, normalization, scoring, state transitions, URL/security validation.
- Integration: SQLite migrations/repositories, analytics aggregation, refresh orchestration with fixture HTTP, provider adapters with mock servers, MCP tool contract.
- UI: accessible filtering, match explanations, marks and undo, settings validation, statistics, both languages, failure states.
- E2E: the Playwright suites start the application with synthetic reports, deterministic adapters and
  disposable data. They cover reading, search with the plan and source outcomes, the library, notes, analysis,
  the preview, cancellation and confirmation of a wiki write with a fixture, settings, statistics, both
  languages, closing and the start.
- Absence of the earlier interfaces: `scripts/old-interfaces.mjs` checks the source in `npm run check`, and
  `check-package.mjs --old-interfaces` checks a package.
- Opt-in smoke: bounded live requests for the retained active sources. Live smoke is never part of deterministic CI.

## Launch plan

These are the original release milestones. The unified interface has separate milestones, listed in
[ROADMAP.md](ROADMAP.md).

- M0 design and governance.
- M1 deterministic discovery and Today view.
- M2 provider and agent analysis.
- M3 local package/update beta.
- M4 GitHub publication.

Each milestone must satisfy its test and documentation gates before the next is called complete.
