# TheRSS Goals

## Current stage: unified interface (approved 2026-12-27)

**Objective.** Have one React interface instead of the two earlier ones, in Chinese by default and in
English as a setting, without losing a current function or any user data. The user approved the
[plan](docs/audits/2026-12-27-unified-ui/PLAN_DRAFT.md) on 2026-12-27.
[ADR 0014](docs/decisions/0014-single-web-interface.md) and
[ADR 0015](docs/decisions/0015-library-identity-and-merge.md) record the decisions.

**Current state (2027-01-01).** The source of version 0.7.0 has only the unified interface. Its
installation and the way back to the version before it were checked, and the user accepted it after a trial.
Milestone 5 is complete, and so is this stage. Nothing of it is pushed, tagged or published.

| Milestone                                     | State                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0-1 Local baseline, including Paper Reader   | Complete: local commit `67113bd`, not pushed                                                                                                                                                                                                                                                                                                                                                 |
| M0-2 Documents, specification and M1 contract | Complete: approved in review round 3 (`ed6ac4f`)                                                                                                                                                                                                                                                                                                                                             |
| M1 今日 and reading                           | Complete: review round 3 approved `f2e891e`. The user accepted it on 2026-12-27 ([contract](docs/audits/2026-12-27-unified-ui/M1_CONTRACT.md), [report](docs/audits/2026-12-27-unified-ui/M1_REPORT.md))                                                                                                                                                                                     |
| M2 发现, 周报 and deeper reading              | Complete: the second full review approved `76be07f`. The user accepted it on 2026-12-28. Merged locally (`550b669`) ([contract](docs/audits/2026-12-27-unified-ui/M2_CONTRACT.md), [report](docs/audits/2026-12-27-unified-ui/M2_REPORT.md))                                                                                                                                                 |
| M3 资料库                                     | Complete: accepted by the user on 2026-12-30 ([contract](docs/audits/2026-12-27-unified-ui/M3_CONTRACT.md), [report](docs/audits/2026-12-27-unified-ui/M3_REPORT.md))                                                                                                                                                                                                                        |
| M4 设置, 统计, 主题, 关闭提醒, 图标和测试包   | Complete: accepted by the user on 2026-12-31 ([contract](docs/audits/2026-12-27-unified-ui/M4_CONTRACT.md), [report](docs/audits/2026-12-27-unified-ui/M4_REPORT.md))                                                                                                                                                                                                                        |
| M5-0 界面语言                                 | Complete in the code: 中文 and English, and analyses in the language of the interface. Each part was reviewed ([contract](docs/audits/2026-12-27-unified-ui/M5_CONTRACT.md), [report](docs/audits/2026-12-27-unified-ui/M5_REPORT.md))                                                                                                                                                       |
| M5-1 切换默认界面                             | Complete: version 0.6.0 replaced the installed application, and the way back was checked. The user accepted it on 2027-01-01, and asked for the check of the way back before the removal. What was not tested is in the [report](docs/audits/2026-12-27-unified-ui/M5_REPORT.md)                                                                                                             |
| M5-2 删除旧界面                               | Complete: accepted by the user on 2027-01-01. This includes the removal, three reviews of the result, the complete checks, the data check with 0.6.0, both packages, the checks in visible windows, the installation and the way back. What was not tested is in the [report](docs/audits/2026-12-27-unified-ui/M5_REPORT.md) ([contract](docs/audits/2026-12-27-unified-ui/M5_CONTRACT.md)) |

**Verifier.** Each code step passes `npm run check`; page changes also pass `npm run test:e2e`.
The list of the earlier interfaces (`scripts/old-interfaces.mjs`) finds nothing in the source or in the packages.
The user accepts each milestone.

**Next.** The user decided on 2027-01-01 to publish this work as one commit in a pull request, and to merge it
when all checks pass.

**Decided.** X1 and U3 are not added back. K4 is answered and does not block the change. The upgrade
check U4 used a sample without research content and synthetic rows, so it does not represent real content.

**CI.** The time limit is now 30 minutes for the `quality` job and 75 minutes for the `desktop` job, and the high
advisory of `npm audit` is closed. In the first run, `desktop` used all of its earlier 60 minutes; with the
window tests corrected it should need about 50.

**Before the first push of this work.** Personal names, local paths and the names of real projects are removed
from the files of this work, and three screenshots are deleted. The commit numbers in the rows above come from
the local history before the merge; the public repository does not have these commits.

**Stop condition (reached on 2027-01-01).** M5-2 is complete: the unified interface is the only interface, the
user has accepted the trial, stored records are intact and the full checks pass. Pushing, publishing, writing to the real
vault and replacing the installed application each need separate authorization.

The sections below are records of completed stages. They name interfaces, commands and files of their time;
version 0.7.0 does not contain the AppKit interface, the earlier web interface or their checks.

## Previous stage: `v0.5.0` unsigned pre-release (2026-11-27)

Since the 2026-11-12 consolidated baseline (`692f9e4`), the following work has shipped:

- **PR #102 (`b51a927`) & PR #104 (`bea65c4`)**: Hardened arXiv `429`/timeout resilience (`RequestPacer`, `arxivClient`, `smoke-sources`) and staggered weekly source-health CI.
- **PR #103 (`42b19c9`) & PR #105 (`2d1b89d`)**: Updated Electron to `45.3.0`, 10 dev-dependency patches, and 3 production minor/patch dependencies (`better-sqlite3`, `fast-xml-parser`, `lucide-react`).
- **PR #106 (`8cba8e4`, Wave 2)**: Delivered multi-constraint Discover ranking (`semantic-discover-v3`), native AppKit I3 time-range/newest-sort controls, and opt-in live `semantic-discover-v3` evaluation (6/6 live runs passed with zero arXiv 429s; [Wave 2 QA](docs/audits/2026-11-20-retrieval-quality-and-time-sort/QA_FINAL.md)).
- **PR #107 (`29ad069`, Wave 3)**: Delivered I5 list-level `llm-wiki` badges & filters (`Discover` & `Saved` via single bounded batch read), P1-6 native **Knowledge Base** Settings pane (vault folder picker, `env > custom > default` resolution, unified ancestor-symlink-safe root policy, read-only diagnostics with remediation hints), hotspot splits (`researchRepository.test.ts`, `researchRepository.ts`, `llmWikiVaultSupport.ts`), and native window-split reconciliation hardening ([Wave 3 contract](docs/audits/2026-11-21-wave3-wiki-badges-vault-settings/CHANGE_CONTRACT.md), [Wave 3 QA](docs/audits/2026-11-21-wave3-wiki-badges-vault-settings/QA_FINAL.md)).
- **PR #108 (`6fa4d25`, Wave 4A)**: Split `native/appkit/node.mm` (1,219L → `nodeInternal.h` 58L, `nodeControls.mm` 182L, `node.mm` 427L, `nodeLayout.mm` 285L, `nodeInteraction.mm` 304L) and `src/renderer/src/App.tsx` (746L → `App.tsx` 488L, `useSidebarResize.ts` 175L, `SavedSignalsView.tsx` 183L), and hardened native window recreation (`readNativePreferences` lazy/bounded legacy migration skipping unnecessary renderer `executeJavaScript` when the saved file of the native preferences exists, plus concurrent `activate` window-creation guard; [Wave 4A contract](docs/audits/2026-11-26-wave4a-structural-health/CHANGE_CONTRACT.md)).
- **PR #109 (`eada433`, Wave 4B & Wave 4C)**: Delivered Daily Papers versioned JSON v1 export ingestion (`ArXiv_Daily_<date>.json` strict Zod priority read with fail-closed validation and smooth Markdown fallback) and `P1-3` confirmation-gated non-paper `llm-wiki` Inbox capture (`LlmWikiInboxService`, `LlmWikiInboxAdapter` with fail-closed `Automation_Runtime_Scopes.json` verification for `therss-inbox-capture`, additive `llm_wiki_inbox_receipt` SQLite table, IPC/preload wiring, and Native AppKit reader + modal confirmation flow; [Wave 4B/4C contract](docs/audits/2026-11-27-wave4b-4c-daily-and-inbox/CHANGE_CONTRACT.md)).
- **PR #110 (`57ce558`, `v0.5.0` pre-release — published)**: Published [`v0.5.0`](https://github.com/dtjgp/TheRSS/releases/tag/v0.5.0) on `2026-11-27T12:41:47Z` pointing to `57ce5585775d271e8d16415c6ca30aace15e71b2` (`main` CI run `45999366729` double-green, downloaded assets verified with `shasum -a 256 -c SHA256SUMS.txt`, [0.5.0 report](docs/audits/2026-11-27-v0.5.0-prerelease/REPORT.md)), and updated local `~/Applications/TheRSS Dev.app` to `0.5.0` via `npm run update:local`.
- **Post-`v0.5.0` CI & governance closeout (current PR)**: Eliminated GitHub macOS VM sidebar-animation frame-starvation flake in `scripts/smoke-native-appkit.mjs`, cleared `hono`/`@hono/node-server` moderate lockfile advisories, added `better-sqlite3@13.2.0` to `allowScripts`, and completed post-publication `v0.5.0` report closeout.

Open items carried over from this stage:

1. **Optional human acceptance**: Physical-keyboard/VoiceOver walk-through and choosing a real arXiv paper for `P0-1` full-text promotion whenever desired.
2. **Deferred (explicitly held)**: Paid Apple Developer signing/notarization & signed auto-updater, Zotero integration, closed-app background refresh, cloud sync, and dormant RSS catalog entries.

## Previous stage: Consolidated `main` (`692f9e4`, PRs #87–#99) & multi-agent workflow

Since the 2026-11-05 Electron 45 / llm-wiki baseline, the following work has merged to `main`:

- **PR #87 (`167c4e2`)**: Closed the Electron 45 `safeStorage` residual risks (`shouldReEncrypt` key-rotation rewrite and credential-clear write ordering).
- **PR #90 (`c0053b7`)**: Connected Discover's Daily Papers view to the local llm-wiki Daily ArXiv Scan shortlist ([research workflow audit](docs/audits/2026-11-06-research-workflow/REPORT.md)).
- **PRs #94–#97 (`5b08902`..`b1ea922`)**: Aligned llm-wiki promotion with the 2026-11-09 vault layout, per-promotion log headings, reading queue placement, and removal of `index.md` writes.
- **PR #98 (`f79e7c9`)**: Fixed NCPSD issue-number-only listings to report explicit `no_results`.
- **PR #99 (`692f9e4`)**: Consolidated My sources defaults, per-search source drafts, Daily Papers empty-state explanations (I2), native local-search wording (I1), SQL-level local-search scopes & truthful truncation (I4), and native sidebar width restoration ([consolidated report](docs/audits/2026-11-12-main-update/REPORT.md)).

## Previous stage: llm-wiki handoff and Electron 45 on `main` (2026-11-05)

On 2026-11-04 PR #84 (`c752ada`) moved the app to Electron 45.2.3, electron-vite 6.0.0 and
lucide-react 1.68.0, and replaced the synchronous `safeStorage` calls with the async API
([change contract](docs/audits/2026-11-04-electron-45-safe-storage/CHANGE_CONTRACT.md)).
Dependabot PRs #81, #82 and #83 are closed as superseded by #84. On 2026-11-05 PR #85
(`22c818f`) merged the llm-wiki read-only state and Obsidian handoff work. Both residual
`safeStorage` risks recorded in #84 were subsequently resolved in PR #87 (`167c4e2`).

## Previous stage: llm-wiki handoff (merged in #85)

The user's 2026-10-28 scope is implemented on `codex/llm-wiki-state`: repair the reviewed
runtime compatibility, show collected paper state in the native reader, and open existing
notes/records in Obsidian. The [delivery report](docs/audits/2026-10-28-llm-wiki-status/REPORT.md)
records passing local gates and the actual read-only vault/Obsidian check. The requested
continuation verifies native button actions and visible postconditions for Recheck and Open,
including record-only, absent and non-paper states. Human physical-input/VoiceOver acceptance
is not claimed. No actual paper write, local install, commit,
push or release was performed. Existing broader collaboration proposals remain deferred.

The [prioritized follow-up list](docs/audits/2026-10-28-llm-wiki-status/PRIORITIES.md)
records the user's requested planning reference. These are proposed next steps, not completed capabilities.
On 2026-10-29 the user selected item P0-2. The native reader now rechecks llm-wiki status after a
confirmed promotion write ends ([change contract](docs/audits/2026-10-29-llm-wiki-post-promotion-refresh/CHANGE_CONTRACT.md)).
It is verified with fixtures only; a real promotion (P0-1) has not run.

## Previous stage: v0.4.0 unsigned pre-release (published)

On 2026-10-27 the user chose to publish `v0.4.0` after PRs #67, #68 and #70 merged, and to
review the release notes before publication. #67 (`70cb68f`), #70 (`2797042`, Vitest and
`@vitest/coverage-v8` 5.0.5 together, `npm audit` 0 vulnerabilities) and #68 (`7581ac9`) are
merged. Issue #34 was closed after a passing source-health run, and database backups older
than 2026-10-26 were moved to the Trash. The release PR changes only the version and documents;
candidate evidence is in the [0.4.0 report](docs/audits/2026-10-27-v0.4.0-prerelease/REPORT.md).
PR #72 merged as `a95e5bf`; its tree equals the candidate tree. The package rebuilt on
`a95e5bf` has the candidate bundle content hash, and the draft `v0.4.0` release has three assets
whose SHA-256 sums pass after download. After the user approved the notes, the `main` CI run
40515580398 on `a95e5bf` passed (`quality` and `desktop`), the manifest recorded that result,
the replaced assets passed SHA-256 checks again, and
[`v0.4.0`](https://github.com/dtjgp/TheRSS/releases/tag/v0.4.0) was published as a pre-release
on 2026-10-27 at 17:12:38 UTC. The tag points to `a95e5bf`. The installed `TheRSS Dev.app` is now 0.4.0 from
`a95e5bf` (see the report for install checks and the open screenshot check). Dependabot PR #71 (`@modelcontextprotocol/sdk` patch) is outside this release.

Next after the release: human acceptance of the native UI; native search scopes and window
restoration ([roadmap](docs/ROADMAP.md)); a decision on Web fallback alignment; the cause of the
native smoke hang in window recreation (now bounded per group, see
[notes](docs/audits/2026-10-27-native-smoke-hang/NOTES.md)); then retrieval quality.

## Previous stage: after the Apple-native UX merge

On 2026-10-26 the user authorized the merge of PR #58 and a local reinstall. PR #58 was
squash-merged as `575d2fd`. After the merge, new high-severity advisories made the CI audit gate
fail on `main`. PR #63 (`f480597`) updated the lockfile only, within the existing ranges
(Electron 44.9.3, Zod 4.6.7, Vite 7.3.7). PR #65 (`148ede4`) makes `smoke:sources` report each
source on its own line, so the source-health issue can name the failing probe. On 2026-10-27,
PR #64 (`6b4b480`) updated React, lucide-react and fast-xml-parser, and PR #69 (`af90d92`) gave
the Web desktop E2E flow a 90 s budget with named phases and classified a Chromium dead-port
stderr line in the native smoke ([notes](docs/audits/2026-10-27-e2e-desktop-timeout/NOTES.md)).
The installed
`TheRSS Dev.app` is built from `f480597`. Its install receipt matches the package hash, all 11
user-data tables match the immediate backup, and the installed app passed 16 native workflow
groups. No new GitHub Release was published; `package.json` remains 0.3.0.

Next, in order: human acceptance of the installed native UI; native search scopes and window
restoration ([roadmap](docs/ROADMAP.md)); a decision on Web fallback alignment; then retrieval
quality (see the [quality baseline](docs/audits/2026-09-07-source-quality/REPORT.md)). Open
issue #34 (source health) and Dependabot PRs remain separate maintenance items.

## Earlier stage: Apple-native UX on the AppKit route (PR #58)

PR #58 implements the [Apple-native UX audit](docs/audits/2026-09-23-apple-native-ux/REPORT.md):
findings F1-F14 and slices S0-S4 are closed, each with its own change contract. The 2026-10-06
[appearance, window-size and package acceptance](docs/audits/2026-10-06-appearance-acceptance/REPORT.md)
covered dark mode, minimum windows and the packaged app; its findings A1-A7 are fixed
([rows and Settings fit](docs/audits/2026-10-06-rows-settings-fit/CHANGE_CONTRACT.md),
[A3-A8 polish](docs/audits/2026-10-06-ui-polish-a3-a8/CHANGE_CONTRACT.md)). Open and recorded:
A8 (toolbar constraint warnings seen only in the capture matrix), R1 (a synthetic Space press
fails with its reason while another app is active), R2 (sheet captures off the active Space).
The user authorized merging PR #58 on 2026-10-06; native search scopes, window restoration and
Web fallback alignment follow on a new branch ([roadmap](docs/ROADMAP.md)). VoiceOver speech,
installation over the existing app and signed distribution remain not run or deferred.

## Earlier stage: 0.3.0 unsigned GitHub pre-release delivery

The user authorized merging PR #49 and publishing a GitHub Release. The release contract is
[here](docs/audits/2026-09-07-public-prerelease/CHANGE_CONTRACT.md); it retains the earlier
Apple signing/notarization deferral and defines `v0.3.0` as an unsigned arm64/macOS 26+ pre-release.
[Release notes](docs/audits/2026-09-07-public-prerelease/RELEASE_NOTES.md) describe artifacts,
verification and remaining limits. The Release page and matching PR/main CI are authoritative for
publication and remote status; a pre-release does not complete the market-ready goal below.

The Apple design reference is adapted in the project UI skill for native AppKit and the Web
fallback. Sources now reads the latest valid local source/Discover observation, distinguishes
failed/partial/no-match outcomes, and shows context, time and reason near the source title.
Global attention prompts are removed. No schema, dependency or global skill changes were needed.
See the [current report](docs/audits/2026-09-07-apple-design-status/REPORT.md).

Current checks pass 687 main and 104 AppKit tests (overlapping suites), eight desktop cases,
and 14 workflow groups for both the new package and exact installed app. All 11 user-data tables
match the immediate installation backup; the previous app is retained. The app is reopened.
The user explicitly authorized GitHub delivery on 2026-09-07. Implementation commits `199be74`
and `541cbdb` are pushed to `codex/market-readiness`, and PR #49 has the updated scope
and validation narrative. Current CI is authoritative only for its matching PR head; see the
[delivery record](docs/audits/2026-09-06-market-readiness/GITHUB_DELIVERY.md).

The prior [direct-interaction changes](docs/audits/2026-09-07-direct-interaction/REPORT.md) remain
in place. [Human UX acceptance](docs/audits/2026-09-06-market-readiness/HUMAN_ACCEPTANCE.md) is
provisionally passed by the user's 2026-09-07 decision; reopen affected items if issues arise.
The [quality baseline](docs/audits/2026-09-07-source-quality/REPORT.md) remains limited; UI checks
do not establish retrieval or analysis accuracy. Custom paid model APIs, VoiceOver and formal
Apple distribution remain deferred. The earlier unreproduced test-window-close event retains
its diagnostic boundary; this iteration observed no new occurrence.

## Deferred goal: Market-ready native research product

The user authorized implementation of all findings in the current UI audit and the work required
to reach market-release quality. The full scope, acceptance IDs and stop condition live in
[`docs/audits/2026-09-06-market-readiness/CHANGE_CONTRACT.md`](docs/audits/2026-09-06-market-readiness/CHANGE_CONTRACT.md).

Complete the native reading, feedback, narrow-window, local-navigation, settings and empty-state
improvements; verify reliability, evidence/security boundaries, accessibility, supported packaging,
installation/rollback, signed distribution/update, documentation and GitHub delivery. Do not call
an unsigned beta market-ready. All requirements need current evidence; missing external release
credentials remain explicit blockers rather than being removed from scope.

Current evidence (2026-09-07): A1-A9 and the current unsigned local acceptance are complete.
The [report](docs/audits/2026-09-06-market-readiness/REPORT.md) preserves the dated source limitations
and future distribution gates. The earlier authorized delivery through `3a33614` was pushed,
[draft PR #49](https://github.com/dtjgp/TheRSS/pull/49) is open, and private vulnerability reporting
is enabled. The [delivery record](docs/audits/2026-09-06-market-readiness/GITHUB_DELIVERY.md) links
the authoritative PR/CI state. Paid signing/notarization and formal distribution remain deferred.

## Completed goal: Core reliability updates

### Objective

Close the highest-risk gaps behind the Discover-centered personal beta: accurate release evidence,
idempotent and auditable local replacement, cancelable/recoverable Discover execution, reopenable
analysis history with stale detection, and bounded local unified search.

### Observable success criteria

- Identical packaged/installed builds do not create duplicate app/database backups; successful
  replacement has one structured receipt and preserves an existing database.
- One renderer owns at most one Discover run. Planning, model/CLI execution, and source HTTP receive
  the same cancellation signal; completed source outcomes remain distinct and retryable without
  rerunning the planner or successful sources.
- Historical analysis artifacts reopen by immutable ID and are classified against the current
  source hash without overwriting old evidence.
- Command-F searches bounded Saved, Discover, and analysis fields in local SQLite without a model,
  source adapter, embedding, telemetry, or network request.

### Verifiers

- Focused RED/GREEN installer, Discover, storage/migration, analysis, local-search, renderer, menu,
  and preload-boundary tests
- `npm run check`
- `npm run test:e2e`
- `npm audit --audit-level=high`
- `npm run package:mac` and `npm run smoke:package`
- scoped diff, secret/debug, architecture, and rollback review

### Stop condition and completion evidence (2026-08-26)

The goal is complete in source/package scope: `npm run check` passed 60 files / 402 tests with
90.29% statements, 80.15% branches, 93.64% functions, and 93.20% lines; Electron E2E passed 2/2;
the production dependency audit found zero vulnerabilities; the unsigned arm64 package and package
smoke passed; isolated install/migration/search tests passed. The packaged `app.asar` is
`80d54e0b63fb900fa2b536c3fb9b72681fbe248edd6fde9b047feeb24d246005`.

The implementation goal initially closed without external mutation. After separate explicit user
authorization, commit `9a9710c` was pushed to `codex/core-reliability-updates`, PR #33 was opened,
and the verified app replaced the installed personal beta with a recoverable app/database backup
and completed install receipt. Merge, release publication, live provider/source access, and real
llm-wiki writes remain unperformed. The user subsequently requested cleanup of that exact timestamped
app/database backup pair; both were moved to macOS Trash and the live app/database remained verified.

## Completed goal: Development workflow hardening

### Objective

Make the agreed Feature Intake → Capability Contract → uncertainty reducer → frozen acceptance →
TDD → verification → independent review → evidence-closeout workflow executable, and repair the
current objective structural violations without changing product behavior.

### Observable success criteria

- `AGENTS.md` routes non-trivial work through one canonical workflow and reusable change contract.
- The workflow distinguishes UI prototypes, technical spikes, and failing-test reproduction.
- Acceptance intent cannot be weakened silently, and independent diff review is an explicit gate.
- An automated architecture check enforces the owned-source line limit in `npm run check`.
- Current owned TypeScript/TSX files satisfy the enforced limit without weakening public APIs,
  SQLite migrations, evidence boundaries, or renderer behavior.

### Verifiers

- Focused RED/GREEN architecture-policy and affected-feature tests
- `npm run check:architecture`
- `npm run check`
- `npm run test:e2e`
- storage/security/diff review and final source-size inventory

### Stop condition

The goal is complete when the workflow and template are durable, automated structural checks pass,
all current violations in their enforced scope are repaired, full checks and Electron E2E pass, and
judgment-only residual risks are recorded rather than silently treated as compliant.

### Completion evidence (2026-08-25)

- Canonical workflow: `docs/DEVELOPMENT_WORKFLOW.md`; reusable contract:
  `docs/templates/CHANGE_CONTRACT.md`.
- `npm run check:architecture` enforces the 800-line owned TypeScript/TSX boundary and passes.
- `npm run check` passed 54 files / 330 tests with 90.46% statements, 80.59% branches, 94.05%
  functions, and 93.37% lines; all builds passed.
- Electron E2E passed 2/2 outside the restricted desktop sandbox.
- Production dependency audit reported zero vulnerabilities; added-line secret and debug scans were
  clean.
- No product behavior, SQLite schema, package/install state, Git commit, push, or publication was
  changed by this goal.

## Completed goal: Discover-centered retrieval

### Objective

Replace the overlapping Today/Interests/Discover product surfaces with one explicit Discover
workflow that uses a configured model, Codex, or Claude Code to plan a bounded search across any
subset of all 22 retained live-verified sources.

### Observable success criteria

- The app opens directly to Discover and exposes no Today or Interests navigation/menu surface.
- Discover defaults to the exact 22-source retained registry and supports inspectable source
  selection without accepting dormant catalog entries.
- arXiv/GitHub execute specialized queries; the other deployed adapters retrieve bounded recent
  records and only return deterministic semantic matches.
- Each selected source records an independent healthy, no-result, or failed outcome; partial
  sessions preserve successful results.
- Configured-source result kinds survive SQLite round-trip and Saved promotion.
- Existing Interest, Today, Saved, analysis, and analytics records remain recoverable.

### Verifiers

- Focused shared/core/storage/renderer tests showing RED then GREEN
- `npm run check`
- `npm run test:e2e`
- rendered Discover, Saved, and Sources inspection
- `npm run smoke:package`

### Stop condition

The goal is complete when the focused and full gates pass, the rendered desktop flow confirms the
five-surface navigation and 22-source Discover selector, and any live-provider/source check not run
is reported as an explicit opt-in boundary.

## Completed goal: Initial version

### Objective

Publish a runnable initial version of TheRSS that gives one research user a personalized daily inbox of arXiv papers and GitHub repositories and lets the user request deeper analysis through configured models or shared Codex/Claude/DeepSeek agent tooling.

### Observable success criteria

- Interest settings support arXiv categories/keywords/exclusions and GitHub keywords/topics/languages.
- Refresh produces normalized, deduplicated items from both source classes.
- Ranking exposes human-readable match reasons.
- Today view supports source filtering and triage state changes.
- Selected items can create and receive analysis artifacts with provenance.
- Model configuration supports at least OpenAI-compatible and Anthropic-compatible protocols without plaintext secret persistence.
- One local MCP server exposes read-only discovery/analysis-context tools by default.
- Development supports hot reload and a documented local installed-beta refresh command.
- CI and local release gates cover lint, type check, tests, coverage, build, and dependency audit.
- The verified source is pushed to GitHub under `TheRSS`.

### Verifiers

- `npm run check`
- `npm run test:coverage`
- `npm run test:e2e`
- `npm run build`
- `npm audit --audit-level=high`
- packaged-app smoke check
- requirement traceability audit in `docs/REQUIREMENTS_TRACEABILITY.md`
- `git ls-remote origin` after publication

### Stop condition

The goal is complete only when every explicit founding requirement has current executable or remote evidence, all release gates pass, and no required capability remains documented as planned-only.

### Completion evidence (2026-08-15)

- Public repository: <https://github.com/dtjgp/TheRSS>
- Local and remote `main` initially matched at `c41e63dce75eee258f9325ef20e23d5ad25a7380`.
- Initial publication CI passed: <https://github.com/dtjgp/TheRSS/actions/runs/31894821844>.
- `npm run update:local` completed the remote pull, locked install, release gates, database backup, packaging, and recoverable application replacement.
- The requirement-by-requirement local evidence remains recorded in `docs/REQUIREMENTS_TRACEABILITY.md`.

## Later goals

- Signed and notarized macOS releases with verified old-to-new automatic replacement.
- Optional Zotero promotion. Confirmation-gated llm-wiki paper promotion is implemented; broader
  Topic/Method writer scope remains pending explicit governance approval.
- Optional background refresh while the application is closed.
- Learned ranking based on explicit user feedback, with explainability retained.
