# Task Plan: TheRSS initial product and release

## Goal

Build and publish a verified initial version of TheRSS: a local-first academic discovery app that presents a daily personalized inbox of arXiv papers and GitHub repositories, supports user-configured model analysis plus Codex/Claude/DeepSeek workflows, and can be iterated and updated with minimal friction.

## Success criteria

- A runnable project exists locally and is pushed to a GitHub repository named `TheRSS`.
- A user can configure arXiv topics/keywords and GitHub interests, refresh sources, and see one ranked daily inbox.
- Every recommendation explains why it matched the user's interests and preserves source provenance.
- Feed or repository metadata remains discovery evidence; paper-level claims require a primary source or full paper.
- The user can configure model endpoints without storing secrets in source control or ordinary app data.
- Codex and Claude Code can inspect selected items through one shared, read-only-by-default agent interface; write or export actions require explicit confirmation.
- Local development supports fast reload, deterministic fixtures, automated tests, and a documented one-command update path.
- Type checking, linting, unit/integration/E2E tests, coverage, build, and security audit satisfy the release gates.

## Status

**Unified interface: M1 to M5 complete and accepted by the user (2027-01-01).** The source of version 0.7.0 has only
the unified interface ([M5 contract](docs/audits/2026-12-27-unified-ui/M5_CONTRACT.md),
[M5 report](docs/audits/2026-12-27-unified-ui/M5_REPORT.md)). The reviews, the complete
checks, both packages, the checks that show windows, the installation, the way back and the trial by the user
are complete. Nothing is pushed or published. `GOALS.md` owns milestone status.

The entries below are records of earlier work. They name interfaces and checks that version 0.7.0 does not have.

**Consolidated interaction refinements and llm-wiki updates merged to `main` (2026-11-12, `692f9e4`).**
PR #87 closed the Electron 45 `safeStorage` residual risks; PR #90 connected Daily Papers to the
local llm-wiki shortlist; PRs #94–#97 aligned llm-wiki promotion layout/logging/reading-queue rules;
PR #98 fixed NCPSD issue-number-only status; PR #99 merged My sources defaults, Daily Papers empty
states (I2), native local-search wording/scopes (I1/I4), and native sidebar restoration
([consolidated report](docs/audits/2026-11-12-main-update/REPORT.md)). `GOALS.md` owns the active
next steps.

**llm-wiki handoff and Electron 45 merged to `main` (2026-11-05).** PR #84
(`c752ada`) moved to Electron 45 with async `safeStorage`; PR #85 (`22c818f`) merged the llm-wiki
slice below. CI passed for both.

**llm-wiki handoff implemented and locally verified (2026-10-29), merged in #85.**
The [task report](docs/audits/2026-10-28-llm-wiki-status/REPORT.md) owns this slice:
reviewed runtime pin, bounded read-only collected state and safe Obsidian opening in the
existing native reader. Current checks pass 832 main/183 AppKit tests, eight Electron cases,
and 16 native fixture groups. Actual vault checks and production API → Obsidian navigation
pass. The continuation verifies native button actions, note/record opening and absent/non-paper
UI, plus 51 related regression cases. Human physical-input/VoiceOver acceptance remains separate;
no real paper write, commit, install, push or release occurred.

**v0.4.0 unsigned pre-release published (2026-10-27).** PRs #64, #67, #68, #69 and #70
are merged; `npm audit` reports 0 vulnerabilities. The release PR changes only the version and
documents. The [0.4.0 report](docs/audits/2026-10-27-v0.4.0-prerelease/REPORT.md) records the
candidate checks (770 main and 162 AppKit tests, archive content/modes/links, 16 native groups
from the extracted app). PR #72 merged as `a95e5bf` with the candidate tree; the rebuilt package
has the same bundle content hash, and the release assets pass SHA-256 checks. After the user
approved the notes and the `main` CI run on `a95e5bf` passed,
[`v0.4.0`](https://github.com/dtjgp/TheRSS/releases/tag/v0.4.0) was published as a pre-release
at 2026-10-27 17:12:38 UTC. The installed `TheRSS Dev.app` is 0.4.0 from
`a95e5bf`.

**Apple-native UX (PR #58) merged on 2026-10-26** as `575d2fd`. Follow-up PR #63 (`f480597`)
restored the CI audit gate with a lockfile-only update, and PR #65 (`148ede4`) gave
`smoke:sources` one line per source. The `TheRSS Dev.app` installed on 2026-10-26 was built from
`f480597` and verified (install receipt, 11 user-data tables, 16 native workflow groups). No new release was
published. GOALS.md records the open items (A8, R1, R2) and the next steps (human acceptance,
search scopes, window restoration, Web fallback decision, retrieval quality).

**Merge and unsigned pre-release authorized.** The user requested PR #49 merge and GitHub
publication. `v0.3.0` ships an arm64/macOS 26+ preview ZIP and verification assets; Developer ID,
notarization and production automatic updates remain deferred. The
[release contract](docs/audits/2026-09-07-public-prerelease/CHANGE_CONTRACT.md) and
[release notes](docs/audits/2026-09-07-public-prerelease/RELEASE_NOTES.md) own this delivery.

**Recorded source feedback and project Apple design adaptation are verified and installed.**
The [current report](docs/audits/2026-09-07-apple-design-status/REPORT.md) records the latest
source/Discover observation projection, explicit local feedback, and native/Web design boundaries.
Checks: 687 main/104 AppKit tests, eight desktop cases, 14 packaged and installed native workflow
groups, and all 11 user-data tables matched to the immediate backup. Prior direct-editing and
navigation improvements remain intact; no new unexpected window close occurred in this iteration.
The user's provisional human UX acceptance persists. Source/model quality remains independently
limited. The user explicitly authorized the two pending commits and draft PR update on 2026-09-07.
Commits `199be74` and `541cbdb` are pushed, and PR #49's body is updated. The
[delivery record](docs/audits/2026-09-06-market-readiness/GITHUB_DELIVERY.md) links the current
PR head checks; prior CI results are not substituted for this delivery.

**All 39 phases through 2026-08-24 are complete.** At that time the head of `main` was the personal
beta (v0.2.0): Discover-centered retrieval over the 22 live-verified sources, confirmation-gated
llm-wiki promotion, and the Apple-native design pass. Builds remain unsigned.

Core reliability is complete as recorded in [`GOALS.md`](GOALS.md). The engineering
update of 2026-09-06 was the complete AppKit working interface on macOS26+, with all five workspaces,
native reading/forms/tables/sheets, shared validated services and an explicit Web rollback.
The [migration audit](docs/audits/2026-09-06-full-appkit/audit.md) owns its acceptance matrix,
current verifiers and evidence boundaries; ADR 0011 supersedes ADR 0010's mixed UI scope.
The subsequent [native UI craft audit](docs/audits/2026-09-06-ui-craft/audit.md) records the
2026-09-06 navigation, action, list, reading and form refinements, current native screenshots
and scoped verification.
The user subsequently authorized all three follow-up improvements plus local installation and
GitHub synchronization. The [completion contract](docs/audits/2026-09-06-ui-workflow-completion/CHANGE_CONTRACT.md)
tracks compact search, shared source groups, native history trends and their delivery evidence.
These features and the preceding polish are implemented and locally installed with verified
app/database backups. The [delivery summary](docs/audits/2026-09-06-ui-workflow-completion/DELIVERY.md)
records full gates and the protected-main publication workflow.
Deferred product work remains in [`docs/ROADMAP.md`](docs/ROADMAP.md); completed phase execution
records live in [`docs/history/PHASE_EXECUTION_HISTORY.md`](docs/history/PHASE_EXECUTION_HISTORY.md).

## Product milestones

| Milestone                      | User-visible outcome                                                        | Exit gate                                       |
| ------------------------------ | --------------------------------------------------------------------------- | ----------------------------------------------- |
| M0 — Foundation                | Scope, architecture, risks, and launch gates are explicit                   | PRD/design/roadmap reviewed against the request |
| M1 — Discovery loop            | Daily arXiv and GitHub items can be collected, matched, ranked, and triaged | Unit + integration + first critical E2E pass    |
| M2 — Analysis loop             | A selected item can be analyzed by a configured model or handed to an agent | Secret-handling and provenance tests pass       |
| M3 — Personal beta             | The app runs locally with fast updates and recoverable data migrations      | Package/smoke/update checks pass                |
| M4 — Published initial version | Repository and CI are available on GitHub                                   | Remote commit and CI state verified             |

## Key questions

1. Which desktop shell best preserves rapid personal iteration while keeping future signed macOS distribution possible?
2. What is the smallest agent contract that works for Codex, Claude Code, and a DeepSeek harness without duplicating state?
3. How should GitHub "trending" be sourced when GitHub has no stable official Trending API?
4. Should background refresh run only while the app is open in the initial version, or use a login helper?

## Decisions made

- The product is a single-user, local-first desktop application, not a multi-user cloud service.
- arXiv abstracts and GitHub metadata are discovery inputs, not scientific evidence.
- The first ranking system must be deterministic and explainable; LLM ranking is an optional second stage.
- Agent integrations share one interface and are read-only by default.
- Apple Developer Program membership is not a prerequisite for the development and personal-beta phases.
- Use Electron + React + TypeScript + Vite for the initial desktop shell.
- Use SQLite as the local operational source of truth; add FTS5 only when a full-text search surface exists.
- Use one bounded official arXiv Atom query per manual refresh; add daily caching and cross-request spacing before any background refresh.
- Implement `GitHub Interest Radar` from official repository search instead of claiming to reproduce the website's undocumented Trending ranking.
- Use one MCP contract for Codex, Claude Code, and compatible harnesses.
- Pin Electron tooling to the compatible Vite 7 / React plugin 5 / TypeScript 5 line instead of unqualified latest versions.
- When an interest profile exists, refresh once on the first app open of the dashboard day if no refresh has completed that day. Keep manual refresh available and retain the last inbox if startup refresh fails.
- Persist a SHA-256 hash of the exact discovery fields sent for analysis, and distinguish a successful empty source response from a non-empty success.
- Publish the initial repository publicly at `https://github.com/dtjgp/TheRSS` as explicitly selected by the user.
- Present saved arXiv papers and GitHub repositories in one dedicated Saved view backed by the existing triage state.
- Invoke local Codex or Claude Code through bounded non-interactive CLI processes; do not attach to or mutate an existing interactive agent session.
- Defer all account-login and synchronization work; expose no login or Sync surface until the user explicitly reopens the product decision.

## Errors encountered

- The Phase 11 renderer test initially failed because the `06 Sync` navigation button was still present. Removing the Sync view and renderer wiring made the negative capability test pass.
- The Phase 11 storage migration test initially failed because the three experimental sync tables remained. The migration now drops only `google_sync_conflict`, `google_sync_account`, and `sync_local_state`, preserving all local research tables.
- The first Phase 8 type check could not narrow the shared model/local-agent response union after assignment. Resolve by retaining the local-agent response in its own typed binding before copying provenance fields.
- The first one-line CLI-detection smoke used top-level await, which `tsx -e` compiled as CommonJS. Resolve by wrapping the read-only smoke in an async function.
- The corrected CLI-detection smoke then hit the known sandboxed `tsx` IPC `EPERM`; the approved out-of-sandbox read-only retry detected both Codex CLI and Claude Code.
- The first `npm audit` attempt could not resolve the registry inside the network sandbox. The approved network retry completed with zero vulnerabilities.
- GitHub authentication was initially invalid. A network-enabled check on 2026-08-15 confirmed the active `dtjgp` keyring login with repository/workflow scopes. Resolved after the user selected public visibility: `dtjgp/TheRSS` was created, `main` was pushed, and CI was verified.
- Initial `npm install` failed because `electron-vite@5.0.0` supports Vite 5–7 while the unqualified latest Vite was 8.2.1. Resolve by pinning the latest compatible Vite 7 release; do not bypass peer checks with `--force`.
- The first sandboxed development launch could not bind `::1:5173`; the approved local launch succeeded outside the network sandbox.
- npm 11 installed the Electron package without its desktop binary. Add `scripts/ensure-electron.mjs` to `postinstall`, explicitly allow the required `better-sqlite3`/`esbuild` scripts, deny the unused Windows installer script, and verify a real Electron launch.
- The first E2E run found a blank renderer because a sandboxed Electron renderer cannot load an ESM preload. Build the preload as bundled CommonJS and keep `sandbox: true` plus context isolation.
- The first local installer used a generic filesystem copy that rewrote relative Electron Framework links into invalid absolute links. Replace it with macOS `ditto`, verify the copied framework links and ICU data, retain the previous app, and add an installed-package renderer/preload smoke test.
- Parallel sandboxed smoke execution caused Electron `SIGABRT`, tsx IPC `EPERM`, and blocked registry DNS. Serial execution with the required desktop/network permissions passed; do not classify the sandbox failure as an application regression.

## Completed phase index

Full execution records: [`docs/history/PHASE_EXECUTION_HISTORY.md`](docs/history/PHASE_EXECUTION_HISTORY.md).

- Phases 0-11: governance, scaffold, discovery loop, model providers, agent integration,
  packaging, verification, GitHub publication, Saved inbox, brand alignment, and the withdrawn
  account-sync experiment.
- Phase 12: Repository cleanup and version-control preservation
- Phase 13: Star-shaped Saved toggle
- Phase 14: Agent-assisted semantic Discover
- Phase 15: Local Data Analytics
- Phase 16: Apple-native editorial inbox
- Phase 17: Apple semantic color system
- Phase 18: Apple-native product and interaction audit
- Phase 19: Apple-native interaction correctness
- Phase 20: Built-in research source catalog
- Phase 21: Paper-specific llm-wiki L1 analysis
- Phase 22: Honest source desks and failed-route repair
- Phase 23: Publish the completed local-first discovery suite
- Phase 24: Explicit X research watchlist
- Phase 25: Retain only the 22 live-verified sources
- Phase 26: Discover-centered product consolidation
- Phase 27: Apple-native Discover refinement and live-source repair
- Phase 28: Local package update and main publication
- Phase 29: Scrollable Discover results and direct paper analysis
- Phase 30: Personal research context
- Phase 31: Local install and publication closure
- Phase 32: Apple system typography
- Phase 33: Install and publish Apple typography
- Phase 34: Native macOS window shortcuts
- Phase 35: Publish native macOS shortcuts
- Phase 36: Confirmation-gated llm-wiki paper promotion
- Phase 37: Backup cleanup, database documentation, and main publication
- Phase 38: Complete product-design remediation and local beta update
- Phase 39: Remove superseded app backups and publish all work
