# Changelog

All notable changes to TheRSS are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project
follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Entries are derived from the
Conventional Commit history on `main`.

TheRSS is currently a personal beta. Builds are unsigned; public distribution still requires a
valid Developer ID, signing, and notarization.

## [Unreleased]

Nothing yet.

## [0.7.0] - not published

This version exists only in the source. It has no tag, no download and no signature.

### Removed

- **The earlier interfaces.** The AppKit interface and the older web interface are deleted from the
  source, and no variable, argument or file selects an interface. There is no switch back. If you need an
  earlier interface, go back to the application that the installation kept, or to the published version 0.5.0
  ([steps in Chinese](docs/LOCAL_UPDATE.md#退回上一个版本)). The
  structure of the data tables did not change.

### Changed

- **The refresh of one source ranks by date and popularity only.** It does not use the old interest profile any
  more, so the score, the reason and the order of an item can change, and an item that the old profile excluded
  can show again. Items that are saved, were saved before they were dismissed, or have an analysis keep their
  content and score. One kind of saved item is an exception: if only a bookmark of the old reading area made it
  a saved item, a refresh updates its title, abstract and score. Its saved mark and its notes stay. The old
  profile stays in the database and is not read. GitHub still has no separate refresh.
- The reason of a paper in a Markdown digest is read after any label of the form `<one word> angle:`. Before, only
  one fixed project name was accepted there. Digests that could be read before can still be read.
- The read-only MCP tool `list_today_items` has the same name, parameters and fields. Its title and description
  now say that it lists historical data of the old Today inbox.

### Fixed

- When a start fails after the data is open, TheRSS waits for the writes that the user confirmed before it
  closes the database and ends. It reports the failure once.
- Closing the window while it loads is not reported as a failed start any more.
- When the refresh of a source fails, the error that is stored and shown no longer has paths of this computer or
  tokens in it. A token with a line break or a space inside is refused before any request, with its own message.
  Errors that were stored before do not change.

## [0.6.0] - not published

This version exists only in the source. It has no tag, no download and no signature.

### Added

- **Unified interface.** One window with 今日, 周报, 发现, 资料库, 统计 and 设置 replaces the separate
  workspaces. It reads daily and weekly reports from a folder that the user chooses, and never changes them.
- **Library.** One row for each paper from all sources and dates, with to-read, saved, analyzed and dismissed
  items, projects, notes with categories, and undo.
- **Language.** 设置 → 外观 → 语言 selects 中文 (default) or English without a restart.
- **Analyses in the language of the interface.** With English, a new analysis is written in English and stores
  its own prompt version. Earlier analyses do not change.
- Settings in the same window: 信息源, 阅读资料, 分析, 连接 and 外观, with a light and a dark theme and zoom
  from 80% to 150%. A reminder appears before unsaved content is lost.
- `npm run package:test` builds the separate application `TheRSS Test.app`, and `npm run check:packages`
  checks both packages, including their version.

### Changed

- **The unified interface is the default.** The previous one stays for one version: quit TheRSS and run
  `open --env THERSS_UI=appkit "$HOME/Applications/TheRSS Dev.app"`. A later version removes it.
- Only one copy of the application runs for each data folder. A second start shows the window of the first.
- A start from the source shows only a notice page. Use `npm run trial:unified`, which has synthetic data.
- A start that fails explains the reason in Chinese and English.
- New application icon.
- In all interfaces, the update of a saved item is offered only for a search result whose time is known and
  later than every known time of the saved content. An earlier result can no longer replace content that a
  refresh of the old interface changed back. There is no offer and no update when a record is damaged or its
  time cannot be verified. Searches from before this version are no longer offered; a new search offers its
  results again. An item with a publication date in the future can also be updated.

### Fixed

- The first upgrade from 0.5.0 could stop because the installer had made the folder `backups/` readable for
  others. The installer and the application now correct such a folder, and refuse links and folders of others.
- The installer checks the integrity and the number of rows of its backup before it replaces the application,
  brings the old application back after a failure, and accepts only one expected package with `--expect`. It
  keeps `install.lock` when the old application is not confirmed to be back. The lock and the receipt have the
  fingerprint of the old application, so that it can be told from an unconfirmed new one.
- A saved key that cannot be read has its own message. It was shown as a general failure, and is not deleted.

### Security

- In all interfaces, an error or a reply of a model service can no longer show its key: the reply is
  dropped, and the error has a fixed text.
- The start checks that the data folder and the database belong to the user and are not links.
- In an English analysis request, a source can no longer write the mark that ends its own text.

## [0.5.0] - 2026-11-27

Unsigned arm64/macOS 26+ pre-release. See the
[release notes](docs/audits/2026-11-27-v0.5.0-prerelease/RELEASE_NOTES.md).

### Added

- **Discover Daily Papers** connected to the local `llm-wiki` Daily ArXiv Scan shortlist (#90),
  now supporting versioned JSON v1 export ingestion (`ArXiv_Daily_<date>.json`, strict Zod
  validation & fail-closed on corruption) with smooth fallback to legacy Markdown digests
  (`ArXiv_Daily_<date>.md`) (#109).
- **Discover multi-constraint ranking (`semantic-discover-v3`)** and native AppKit I3 time-range /
  newest-first sort controls (#106).
- **`llm-wiki` read-only status & Obsidian handoff**: reader-level membership check + post-promotion
  auto-recheck (#85), Discover & Saved list-level `llm-wiki` badges & filters via single bounded
  batch read (#107), and native **Settings › Knowledge Base** pane with vault folder picker,
  `env > custom > default` resolution, ancestor-symlink-safe root policy, and read-only diagnostics
  with remediation hints (#107).
- **Confirmation-gated non-paper `llm-wiki` Inbox capture (`P1-3`)** (#109): preview/confirm flow
  for GitHub repos, Hugging Face models/datasets, and research articles into `llm-wiki/Inbox/` with
  fail-closed `Automation_Runtime_Scopes.json` verification (`therss-inbox-capture`), atomic `wx`
  writes, `metadata-only` evidence boundary, `log.md` + `Automation_Conversations/` audit records,
  and additive SQLite receipt storage (`llm_wiki_inbox_receipt`).
- **My sources defaults & per-search source drafts**, SQL-level local search scopes with truthful
  truncation reporting, Daily Papers empty-state explanations, and native sidebar width restoration
  (#99).
- **Promoted paper notes** added to the `llm-wiki` reading queue (#96), with write-set preview
  surfaced first in the promotion sheet (#79).

### Changed

- Upgraded to **Electron 45.3.0** with async `safeStorage` (#84, #103), `electron-vite` 6.0.0, and
  current production & dev dependencies (`better-sqlite3`, `fast-xml-parser`, `lucide-react`,
  `@modelcontextprotocol/sdk`, Playwright, ESLint, Prettier, TypeScript-ESLint) (#71, #80, #100,
  #103, #105).
- Aligned `llm-wiki` paper promotion with the 2026-11-09 vault layout, per-promotion `log.md`
  headings, and removal of deprecated `index.md` writes (#94, #95, #97).
- Modularized structural hotspots: split `native/appkit/node.mm`, `src/renderer/src/App.tsx`,
  `src/core/storage/researchRepository.ts`, `researchRepository.test.ts`, `llmWikiVaultSupport.ts`,
  and extracted `src/main/llmWikiRuntimeWiring.ts` (#107, #108, #109).
- Staggered scheduled `Source Health` CI to weekly off-hours with widened retry bounds (#104).
- Bounded each native smoke group with explicit hang diagnostics (#75).

### Fixed

- Hardened arXiv `429`/timeout resilience in `RequestPacer`, `arxivClient`, and `smoke-sources`
  (#102).
- Hardened native window recreation (`readNativePreferences` lazy/bounded legacy migration skipping
  unnecessary renderer `executeJavaScript` when `native-ui.json` exists, destroyed-window guards,
  and concurrent `activate` window-creation guard) (#108) and native sidebar split reconciliation
  (#107).
- Reported NCPSD issue-number-only listings as explicit `no_results` (#98).
- Staged local beta replacement inside a hidden temporary directory (#78) and rendered confirmation
  alerts without warning icons (#76).

### Security

- Closed Electron 45 async `safeStorage` residual risks: automatic re-encryption on key rotation
  (`shouldReEncrypt`) and ordered credential-clear persistence (#87).
- Unified ancestor-symlink-safe vault root enforcement across all `llm-wiki` readers, diagnostics,
  paper promotion, and Inbox capture (#107, #109).

## [0.4.0] - 2026-10-27

Unsigned arm64/macOS 26+ pre-release. See the
[release notes](docs/audits/2026-10-27-v0.4.0-prerelease/RELEASE_NOTES.md).

### Added

- Apple-native window structure on the AppKit route (#58): a unified toolbar with the window
  title and a local search field, a source-list sidebar with Command-1 to Command-4, native
  Discover progress with Cancel, a segmented result-kind filter, a source picker in a popover,
  kind glyphs and a Saved star in rows, native empty states, Settings in its own window, a
  read-only record window on double-click, Share and row drag to other apps, macOS system text
  styles, and display dates in the system language.

### Changed

- Local search moved from a modal sheet to the toolbar search field; Command-F focuses it (#58).
- Discover fits the window without paging; only the list and reading panes scroll (#58).
- `smoke:sources` reports each source on its own line and no longer stops at the first failure,
  so the source-health issue names the failing probe (#65).
- Production dependencies: React and react-dom 19.3.1, lucide-react 1.61.0, fast-xml-parser
  5.11.2 (#64).
- The Web desktop E2E flow has its own 90 s budget and eleven named `test.step` phases, because
  CI macOS runners took 23.7-45.0 s for the same code (#69).
- Development dependencies: Vitest and `@vitest/coverage-v8` 5.0.5, upgraded together; Dependabot
  now groups `vitest` and `@vitest/*` (#70). Playwright 1.64.1, electron-builder 26.18.0, ESLint
  10.13.0, typescript-eslint 8.72.0, Prettier 3.9.10, jsdom 30.1.3 and other minor updates (#68).

### Fixed

- Rows place the subtitle under the measured title, and Settings fits each pane and refits after
  a zoom change (#58).
- Search details, notices and Analytics show plain labels, scoped notices and an empty-state for
  analysis history (#58).
- The native smoke stderr check treats the exact Chromium dead-port process-policy line as a
  platform diagnostic, as it already did for the invalid-argument form (#69).

### Security

- Lockfile-only update for new high-severity advisories: Electron 44.9.3, Zod 4.6.7, Vite 7.3.7,
  and transitive undici and body-parser (#63).
- The Vitest 5 upgrade removes the three moderate `vitest`/`@vitest/mocker` advisories; `npm audit`
  reports 0 vulnerabilities (#70).

## [0.3.0] - 2026-09-07

Unsigned arm64/macOS 26+ pre-release. See the
[release notes](docs/audits/2026-09-07-public-prerelease/RELEASE_NOTES.md).

### Added

- Complete AppKit working interface for Discover, Saved, Sources, Data Analytics, Settings and
  local search.
- Explicit Saved snapshot update that keeps Saved time and analysis history.
- Scheduled `Source Health` workflow that re-probes arXiv, GitHub, and the configured sources
  daily and files (or updates) a `source-health` issue on regression.
- macOS CI job running the Electron end-to-end flow, an unsigned `--mac dir` package, and the
  packaged-app smoke check. These gates were previously local-only.
- This changelog.

### Changed

- README now states the coverage measurement scope (`src/core` and `src/shared`) instead of
  presenting the figure as whole-repository coverage.

## [0.2.0] - 2026-08-24

Discover-centered retrieval, llm-wiki promotion, and the Apple-native design pass.

### Added

- **Discover as the primary search workflow.** A natural-language research question is expanded
  into an inspectable, bounded plan by a configured model, Codex, or Claude Code, then executed
  by TheRSS across the 22 live-verified sources. Replaces the overlapping Today/Interests
  surfaces. (`7227547`)
- **Promote to llm-wiki** for eligible arXiv papers: exact-version PDF download, local Codex
  full-text analysis, target-path preview, and a confirmation-gated vault write covering the PDF,
  source sidecar, L2 note, Topic/Method backlinks, and audit record. (`6135737`)
- **Personal Prompt** in Settings, applied as auxiliary Discover context while the current
  question remains the primary instruction. (`715e075`)
- Expanded local-first research workflow, including the searchable Sources directory over the
  22 retained sources with separated catalog membership, dated verification, record health, and
  local cache time. (`7e24df9`)
- Collapsible sidebar with pointer and keyboard width adjustment between 184–360 px, with
  Settings pinned to the bottom application tool region. (`9243453`)

### Changed

- Adopted Apple system typography — SF Pro Text for body and controls, SF Pro Display for
  display headings. Third-party font files are no longer bundled. (`e7fb39c`)
- Completed the native design remediation pass across Discover, Saved, Sources, and Analytics,
  including forced-colors and 200% zoom handling. (`a514197`)
- Search progress reports a genuine indeterminate state rather than a synthetic completion
  percentage, and result animation honors the macOS Reduced Motion setting. (`715e075`)

### Fixed

- Restored the native macOS window-close shortcut. (`ca24931`)
- End-to-end agent fixtures now use a portable working directory. (`fc1f6ed`)

### Security

- API keys are encrypted through Electron `safeStorage`; ciphertext only in SQLite, never
  returned to the renderer. Remote model endpoints must be HTTPS, with HTTP allowed only for
  loopback addresses.

## [0.1.0] - 2026-08-15

Initial public release: the daily discovery loop, the analysis loop, the personal beta package,
and first GitHub publication (milestones M1–M4).

### Added

- Interest configuration for arXiv categories/keywords/exclusions and GitHub
  keywords/topics/languages. (`29e87d7`)
- arXiv and GitHub source adapters with normalization, deduplication, deterministic ranking, and
  human-readable match reasons. (`29e87d7`)
- SQLite persistence, the Today view, triage states, and persisted source health. (`29e87d7`)
- Provider profiles for OpenAI-compatible (including DeepSeek-compatible) and
  Anthropic-compatible protocols, with encrypted secret storage and explicit connection testing.
  (`c6e502a`)
- Read-only MCP server exposing local discovery and analysis context to Codex, Claude Code, and
  other compatible clients. (`c6e502a`)
- Dedicated Saved shelf plus bounded, user-initiated local Codex/Claude CLI analysis with full
  provenance (provider, model, prompt version, source hash, timestamp). (`c6e502a`)
- Local Data Analytics covering result volume and deep-analysis provenance history. (`85577a0`)
- Personal beta packaging, the separately named `TheRSS Dev.app` install target, and the
  backup/migrate/install/rollback scripts. (`c6e502a`)
- CI workflow covering format, lint, type check, tests, coverage, build, and dependency audit.
  (`409cdef`)

[Unreleased]: https://github.com/dtjgp/TheRSS/compare/v0.5.0...HEAD
[0.7.0]: https://github.com/dtjgp/TheRSS/compare/v0.5.0...HEAD
[0.6.0]: https://github.com/dtjgp/TheRSS/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/dtjgp/TheRSS/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/dtjgp/TheRSS/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/dtjgp/TheRSS/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/dtjgp/TheRSS/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/dtjgp/TheRSS/releases/tag/v0.1.0
