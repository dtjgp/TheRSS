# Paper Reader (Plan B) Integration & Verification Report

- **Date**: 2026-12-24
- **Workspace**: a local worktree outside this repository (baseline `9c4fa372dd8c1fe53e844173ca6a41ae78cb90d3`)
- **Host**: macOS `27.3.1` (build `26C91`), `arm64` (`/usr/bin/sw_vers`)
- **Contract & Spec**: `docs/audits/2026-12-24-reader-b/CHANGE_CONTRACT.md`, `docs/audits/2026-12-24-reader-b/DEMO.md`, `docs/decisions/0013-restricted-reader-html-surface.md`

---

> Sections 1–6 record earlier integration runs. See section 7 for the complete rollback plan and section 8 for the current verification results.

## 1. Executive Summary

Plan B (**原生三栏 HTML 阅读与研究关联集成**) has been integrated across the default macOS AppKit desktop route and the React compatibility fallback (`THERSS_UI=web`), built directly on top of the pre-integrated read-only report reader and per-source SQLite state modules without modifying any of those 15 storage/reportReader files or `package-lock.json`.

Key delivered capabilities:

- **Opt-in, zero-scan default**: Paper Reader starts disabled (`enabled: false`), performs zero report-source filesystem reads while disabled, and requires explicit user opt-in. Source precedence (`env > reader-custom > wiki-custom > unconfigured`) applies only after enabling; fixture mode isolates `THERSS_E2E_READER_ENV_PATH` and ignores `THERSS_LLM_WIKI_PATH`.
- **Narrow restricted native HTML reader (ADR 0013)**: `TRReaderHtmlView` (`native/appkit/readerHtml.mm`) wraps a non-persistent `WKWebView` with `allowsContentJavaScript = NO`, `javaScriptCanOpenWindowsAutomatically = NO`, `TRRestrictedContentController` blocking all script message handlers and user scripts, deny-all CSP (`default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';`), fixed-template validation (`isTrustedReaderHtmlDocument`), navigation/popup cancellation, automatic system dark/high-contrast sync, automatic 4,000,000-character native-budget plain-text fallback, and zero-JS native scroll-position retention keyed by opaque `${sourceScope}::${kind}::${date}::${arxivId}::${tab}` across Discover returns (resetting to top on source switch).
- **Declarative React Web fallback (`THERSS_UI=web`)**: Pure JSX Markdown rendering (`SafeMarkdownBlocks`, zero `dangerouslySetInnerHTML`, all source Markdown URLs non-navigable, literal fallbacks for ragged/oversized tables and >6,000-line docs), declarative SVG research graph (`ReaderGraphPanel`), independent scrollable detail pane with post-mount scroll restoration across Discover returns, dark/150%-zoom responsive styling, and StrictMode-safe Settings dirty tracking.
- **Evidence-backed research graph & local state**: Deterministic graph (`src/shared/readerGraph.ts`) linking weekly `sourceDate` citations to older daily editions (beyond the latest 10-day window) with Back history, plus bookmarks, read state, project labels, and personal notes persisted in local SQLite per opaque `src_<sha256>` source scope.
- **Format & handoff safety**: Auto mode prefers JSON v1, falls back to Markdown only when no JSON file exists for that date, and fails closed on corrupted JSON until the user explicitly chooses Markdown. Optional Obsidian handoff is off by default and requires active `expectedScope`, concrete `format: 'json' | 'markdown'`, verified edition date/format, and complete identity-verified note scans.

---

## 2. File Inventory

### Added / Modified by This Integration

- **ADR & Product Docs**:
  - `docs/decisions/0013-restricted-reader-html-surface.md` (new)
  - `PRODUCT.md` (modified)
  - `docs/audits/2026-12-24-reader-b/REPORT.md` (new)
  - `docs/audits/2026-12-24-reader-b/screenshots/` (1 screenshot is kept)
- **Shared Reader Layer**:
  - `src/shared/readerWorkspace.ts`, `src/shared/readerWorkspace.test.ts` (new)
  - `src/shared/readerGraph.ts`, `src/shared/readerGraph.test.ts` (new)
  - `src/shared/readerDocument.ts`, `src/shared/readerDocument.test.ts` (new)
  - `src/shared/api.ts`, `src/shared/ipc.ts` (modified — 7 typed reader methods/channels)
- **Main Process, Preload & Native AppKit Bridge**:
  - `src/main/readerService.ts`, `src/main/readerService.test.ts` (new)
  - `src/main/index.ts`, `src/main/windowApplication.ts`, `src/main/windowApplicationRuntime.ts`, `src/preload/index.ts` (modified)
  - `src/main/windowApplication.contract.test.ts`, `src/main/windowApplicationRuntime.test.ts` (modified)
  - `native/appkit/readerHtml.mm` (new)
  - `native/appkit/ui.h`, `native/appkit/host.mm`, `native/appkit/node.mm`, `native/appkit/nodeLayout.mm`, `native/appkit/nodeInteraction.mm`, `native/appkit/bridge.mm`, `scripts/build-native-appkit.mjs` (modified)
- **Default AppKit UI & Tests**:
  - `src/main/appkit/reportReader.ts`, `src/main/appkit/reportReaderView.ts`, `src/main/appkit/settingsReader.ts` (new)
  - `src/main/appkit/reportReader.test.ts`, `src/main/appkit/reportReader.workflows.test.ts` (new)
  - `src/main/appkit/presentation.ts`, `src/main/appkit/presentation.test.ts`, `src/main/appkit/discover.ts`, `src/main/appkit/settingsWiki.ts`, `src/main/appkit/settings.ts` (modified)
- **React Web Fallback UI & Tests**:
  - `src/renderer/src/reportReaderSession.ts`, `src/renderer/src/ReportReaderContent.tsx`, `src/renderer/src/ReportReaderDetail.tsx`, `src/renderer/src/ReportReaderList.tsx`, `src/renderer/src/ReportReaderView.tsx`, `src/renderer/src/styles/reader.css` (new)
  - `src/renderer/src/ReportReaderContent.test.tsx`, `src/renderer/src/ReportReaderView.test.tsx`, `src/renderer/src/ReportReaderView.workflows.test.tsx` (new)
  - `src/renderer/src/DiscoverView.tsx`, `src/renderer/src/SettingsView.tsx`, `src/renderer/src/main.tsx` (modified)
- **E2E & Native Smoke**:
  - `e2e/paper-reader.spec.ts` (new)
  - `scripts/smoke-appkit-controls.mjs`, `scripts/smoke-native-appkit.mjs` (modified)

### Untouched Pre-Integrated Files (Verified Unchanged)

- `src/shared/readerState.ts`, `src/shared/readerState.test.ts`, `src/shared/reportReader.ts`, `src/shared/reportReader.test.ts`
- `src/core/storage/readerStateStore.ts`, `src/core/storage/readerStateStore.test.ts`, `src/core/storage/researchRepository.ts`, `src/core/storage/researchSchema.ts`
- `src/core/integrations/reportReader.ts`, `src/core/integrations/reportReader.test.ts`, `src/core/integrations/reportReader.fixtures.ts`, `src/core/integrations/reportReaderFiles.ts`, `src/core/integrations/reportReaderMarkdown.ts`, `src/core/integrations/reportReaderNotes.ts`, `src/core/integrations/reportReaderNotes.test.ts`
- `package-lock.json` (existing workspace diff untouched)

---

## 3. Verification Results

| Gate / Command                                                                                                     | Result                                       | Key Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check:architecture`                                                                                       | **PASS** (exit 0)                            | All owned TS/TSX files under `src/` are `<= 800` lines.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `npm run format:check`                                                                                             | **PASS** (exit 0)                            | All matched files pass Prettier.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `npm run lint`                                                                                                     | **PASS** (exit 0)                            | 0 ESLint errors, 0 warnings across repository.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `npm run typecheck`                                                                                                | **PASS** (exit 0)                            | `tsc --noEmit` 0 errors (strict + `exactOptionalPropertyTypes`).                                                                                                                                                                                                                                                                                                                                                                                                          |
| `npm run test:coverage`                                                                                            | **PASS** (exit 0)                            | **171/171 files, 1,269/1,269 tests** (v8: 93.10% stmts / 85.18% branches / 96.36% funcs / 95.23% lines).                                                                                                                                                                                                                                                                                                                                                                  |
| `npm run test:appkit`                                                                                              | **PASS** (exit 0)                            | **46/46 files, 263/263 tests** (v8: 90.28% stmts / 83.44% branches / 89.05% funcs / 93.24% lines).                                                                                                                                                                                                                                                                                                                                                                        |
| Targeted coverage on new main/renderer modules (`readerService.ts`, `ReportReader*.tsx`, `reportReaderSession.ts`) | **PASS** (exit 0)                            | **6/6 files, 25/25 tests** (v8: **91.00% stmts / 85.12% branches / 96.96% funcs / 94.27% lines** — every file individually meets or exceeds 80% on all 4 metrics).                                                                                                                                                                                                                                                                                                        |
| `npm run build`                                                                                                    | **PASS** (exit 0)                            | Electron main/preload/renderer + native glass/AppKit (`arm64`) + MCP bundle built cleanly (2 pre-existing `-Wshadow-ivar` warnings in `native/appkit/host.mm:144`).                                                                                                                                                                                                                                                                                                       |
| `npm run test:e2e`                                                                                                 | **PASS** (exit 0)                            | **12/12 Playwright Electron tests passed** (41.8s), including `e2e/paper-reader.spec.ts` (opt-in default, Markdown-only auto-fallback, corrupted JSON fail-closed + `Try Markdown format`, Weekly->Graph->older Daily jump & Back, real scroll restore across Discover return, dark/150%-zoom contrast & reachability, cold-start SQLite persistence, Source A/B isolation, disconnect) and `e2e/daily-papers.spec.ts`.                                                   |
| `npm run smoke:appkit`                                                                                             | **PASS** (exit 0)                            | **18/18 native AppKit workflow groups** + **21/21 native AppKit component containment groups** passed with screenshots captured (`webElementCount: 0`, `captureFailures: []`, `applicationErrors: []`). Direct stdout measurement from this run on macOS 27.3.1 (`26C91`, `arm64`): `top=6026a3fc58d1`, `scrolled=99907e69ea65`, `returned=99907e69ea65` (`loadCount` unchanged), `sourceB=6026a3fc58d1` (same daily JSON & long note from a second source reset to top). |
| `npm run smoke:native`                                                                                             | **1 pre-existing baseline failure** (exit 1) | **12 PASS, 1 FAIL (13 checks total)**; `the native menu carried the expected entries` failed solely because the pre-existing `Share` context-menu entry is present in baseline `9c4fa372` (`["Open in Browser","Copy Link","Share","---",...]`). Unrelated to Paper Reader and left untouched.                                                                                                                                                                            |

### Fresh Visual Evidence

Four screenshots were taken. Three of them (native wide light, native narrow dark, web wide light) were removed before publication; the fourth is kept:

- Web fallback narrow dark 150% zoom (partial zoomed viewport capture at 150%; full-window supplement remains with coordinator/PM review): `docs/audits/2026-12-24-reader-b/screenshots/paper-reader-web-narrow-dark-150.png`

---

## 4. Notable Defects Caught & Resolved During Integration

1. **Nested inline code/math in Markdown links & URL protection** (`src/shared/readerDocument.ts`): Replaced placeholder expansion with a single-pass scanner so raw URLs are never formatted (`$USD$` stays literal in `title`) while nested inline code/math in link labels render cleanly.
2. **4,000,000-character native presentation limit** (`src/main/appkit/reportReaderView.ts`): Escaped HTML exceeding 4,000,000 characters automatically falls back to complete plain text with `reader-html-limit-notice` without truncation or raising the native cap.
3. **Concurrent settings mutation & Obsidian identity mismatches** (`src/main/readerService.ts`): Added monotonic `configGeneration` post-await re-checks blocking stale reads/writes/opens after disable or source switch; required `expectedScope` and concrete `format: 'json' | 'markdown'` on `openInObsidian`, verifying exact Markdown frontmatter dates and failing closed on incomplete note scans.
4. **Cross-source draft & stale-error isolation** (`src/main/appkit/reportReader.ts`, `src/renderer/src/ReportReaderView.tsx`): Keyed unsaved note/project drafts by `${sourceScope}::${arxivId}` with `clearRevision` bumps and cleared stale read errors on source switch/disconnect.
5. **Filter auto-selection note synchronization** (`src/main/appkit/reportReader.ts`, `src/renderer/src/ReportReaderView.tsx`): Filter changes, read/bookmark mutations, and date switches under an active filter now immediately load the newly selected visible paper's note.
6. **React StrictMode dirty-guard & post-mount scroll restoration** (`src/renderer/src/SettingsView.tsx`, `src/renderer/src/ReportReaderView.tsx`, `src/renderer/src/styles/reader.css`): Moved parent `onDirtyChange` notifications out of state updaters into a deduplicated effect without disabling ESLint hooks rules; gave `.paper-reader`/`.reader-workspace` bounded viewport height so `.reader-detail` scrolls independently and restores non-zero `scrollTop` after re-mounting; resolved dark-mode secondary-button contrast and verified post-transition contrast in E2E.
7. **Zero-JS native AppKit scroll-position retention** (`native/appkit/readerHtml.mm`, `native/appkit/node.mm`, `native/appkit/host.mm`): Retained the live `TRReaderHtmlView` on `TRHost` keyed strictly by opaque `readerKey` (cleared on source/date/paper/tab change and window dispose) and verified empirically on macOS 27.3.1 using real AppKit `scrollWheel:` events and `WKWebView.takeSnapshotWithConfiguration:` viewport hashes with `allowsContentJavaScript = NO`.

---

## 5. Residual Risks & Acceptance Boundaries

- **Human & independent QA sign-off still required**: Automated Playwright E2E, AppKit fixture workflows, and captured screenshots do not replace human physical-keyboard navigation, macOS VoiceOver review, or independent QA/security review.
- **Pre-existing `smoke:native` context menu expectation**: `scripts/smoke-native-surfaces.mjs` expects the older context-menu label list without `Share`; untouched because it predates this task and is outside Paper Reader scope.
- **Native scroll measurement granularity**: Because macOS `WKWebView` hosts scrolling out-of-process without exposing a local `NSAccessibilityScrollBarRole` child or JS bridge, native scroll-preservation testing verifies rendered viewport identity via `WKWebView.takeSnapshotWithConfiguration:` hashes rather than numeric pixel offsets.

---

## 6. Resumed Verification Addendum (R1–R12 Post-Repair Integration Pass)

- **Scope edited in this pass**:
  - `src/main/appkit/settingsReader.test.ts` (new): Added focused R4 unit tests using `nativeHarness` and controllable deferred `getReaderConfig` promises verifying concurrent `load()` deduplication, late resolve/reject suppression after `dispose()` (no redraw, no dirty/settings change notifications), post-dispose `load()` no-op, and non-forced repeat `load()` deduplication once loaded.
  - `e2e/paper-reader.spec.ts` (modified): Updated the narrow-layout scroll verification block to use the supported `820×720` main-window minimum width (`src/main/index.ts` `minWidth: 820`) with `1.25×` zoom instead of `700×720`, explicitly asserted `matchMedia('(max-width: 760px)').matches === true`, and preserved all existing `.reader-detail` `overflowY: 'visible'`, `<main>` scroll restore across Discover return, and cross-paper reset-to-0 assertions without modifying production `minWidth`, thresholds, menu, or defaults.
  - `docs/audits/2026-12-24-reader-b/REPORT.md` (modified): Recorded exact gate exit codes, counts, coverage, screenshot evidence, and limitations.

### Gate Results (Serial Execution)

| Gate / Command                                                                           | Exit | Result / Key Evidence                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx vitest run --config vitest.appkit.config.ts src/main/appkit/settingsReader.test.ts` | `0`  | **1/1 file, 2/2 tests passed**.                                                                                                                                                                                                                                                                                             |
| `npm run test:appkit`                                                                    | `0`  | **49/49 files, 274/274 tests passed** (v8: 90.77% stmts / 84.38% branches / 89.39% funcs / 93.49% lines). `src/main/appkit/settingsReader.ts` raised from 79.16% branches to **97.58% stmts / 84.72% branches / 100% funcs / 100% lines**.                                                                                  |
| `npx playwright test e2e/paper-reader.spec.ts`                                           | `0`  | **1/1 passed (3.4s)**; verified `820×720` at `1.25×` zoom triggers `max-width: 760px`, `.reader-detail` switches to `overflowY: 'visible'`, `<main>` scroll restores across Discover return, and switching papers resets `<main>.scrollTop` to `0`.                                                                         |
| `npm run check`                                                                          | `0`  | Architecture (`<= 800` lines), Prettier, ESLint, TypeScript, `test:native-fsat`, `test:coverage` (v8: 93.51% stmts / 86.19% branches / 96.49% funcs / 95.66% lines; exact test count pending verification), `test:appkit` (49 files, 274 tests), and `build` all passed.                                                    |
| `npm run test:e2e`                                                                       | `0`  | **12/12 Playwright Electron tests passed (40.7s)** (`test-results/compatibility/.last-run.json` reports `"status": "passed"`, `failedTests: []`).                                                                                                                                                                           |
| `npm run smoke:appkit`                                                                   | `0`  | **18/18 native AppKit workflow groups** + **21/21 native AppKit component acceptance groups** passed (`passed: true`, `webElementCount: 0`, `errors: []`, `platformDiagnostics: []`, `nativeRoot: "TRCanvas"`; viewport scroll hashes `top=6026a3fc58d1 scrolled=99907e69ea65 returned=99907e69ea65 sourceB=6026a3fc58d1`). |
| `npm run smoke:native`                                                                   | `1`  | **12 PASS, 1 FAIL (13 checks total)** — solely the pre-existing baseline `Share` context-menu entry mismatch (`["Open in Browser","Copy Link","Share","---","Copy Title","Copy Citation","---","Save to Saved","Analyze…"]`); preserved untouched.                                                                          |

### Fresh Screenshot & Native Evidence Paths

- Native AppKit wide light & narrow dark (regenerated this run; the images are not published):
  - `test-results/appkit-native/result.json`
- Web compatibility fallback (regenerated this run):
  - `test-results/compatibility/paper-reader-Paper-Reader--63266-stence-and-source-isolation/paper-reader-web-narrow-dark-150.png`

### Outstanding Limitations

- Automated tests, AppKit fixture workflows, and captured screenshots do not substitute for manual UX inspection, physical-keyboard navigation, or macOS VoiceOver acceptance.
- Pre-existing `npm run smoke:native` `Share` menu expectation failure remains untouched outside Paper Reader scope.
- Of the 94 pre-existing modified/untracked files in `reader-b`, 2 were updated as planned in this pass (`e2e/paper-reader.spec.ts` and `docs/audits/2026-12-24-reader-b/REPORT.md`), the other 92 remain unchanged, and 1 new file was added (`src/main/appkit/settingsReader.test.ts`), totaling 95 files (excluding workspace-generated lockfile diff). No install, commit, push, or live vault/network calls were performed.

---

## 7. Rollback plan for the integrated reader

Disable Paper Reader in settings to stop new reader operations. Preserve local settings, bookmarks, notes and the original source files. A system application can still complete an action that it already received.

For a complete code rollback, use an isolated clean build of baseline `9c4fa372dd8c1fe53e844173ca6a41ae78cb90d3`. Preserve the working tree and the user's data. A partial rollback of the views leaves other reader components active. Treat the following parts as one change.

- Remove the reader-specific AppKit host and restricted document surface, React views, settings, preload and IPC changes. Restore the original native build inputs in `scripts/build-native-appkit.mjs`.
- Restore the previous main-process wiring, read and handoff services, shared types, integration modules and SQLite initialization. Preserve the existing database. Leave the additive reader tables in place. Do not copy records between source identities.
- Exclude `native/fsat/binding.cc`, `scripts/build-native-fsat.mjs`, `scripts/test-native-fsat.mjs` and `scripts/smoke-reader-fsat-package.mjs` from the baseline build. Restore the original `package.json` build, test and check scripts and the original `build.asarUnpack` entries. Build in an empty output directory so no stale `out/native-fsat/therss-fsat.node` or packaged copy remains. Preserve unrelated lockfile metadata.
- Restore the corresponding test, smoke, product and ADR changes together. Verify the baseline with disposable profiles and synthetic sources before any rollout. Check Discover, Saved, local search and settings. Compare the native menu result with the known baseline.

`src/core/storage/readerStateStore.test.ts` covers an existing database, migration failure and reopen. A full application downgrade on a user's database has not been tested.

## 8. Verification after the second independent review

This section supersedes earlier gate counts for the current uncommitted integration. The coordinator compared the working files with the 109-file test snapshot before changing this report. Worktree setup metadata in `package-lock.json` is excluded. No application source changed during this verification.

- `npm run check` exited 0. Native filesystem tests passed 21/21. Vitest passed 1,393 tests in 188 files. The overlapping AppKit suite passed 278 tests in 51 files. Statements, branches, functions and lines reached 93.54%, 86.34%, 96.51%, 95.69% and 90.84%, 84.75%, 89.29%, 93.58% respectively. The compiler reported two existing shadow warnings in `native/appkit/host.mm`.
- The Playwright report for `npm run test:e2e` records 12 passes without retries or skips. The original process exit code was unavailable.
- The coordinator ran the build and both steps of `smoke:appkit` in order with separate evidence directories. All three commands exited 0. The native window passed 18 workflow groups and the controls passed 21 groups. The restricted view used a nonpersistent store, disabled JavaScript, and rejected external, file and script navigation.
- With matching synthetic documents, scrolling changed the viewport. Returning from Discover restored the same scrolled pixels without reloading. Source B had a different scope and showed the top pixels. Returning to A restored the A scope. The cache epochs advanced independently. These checks compare rendered pixels, without measuring a numeric scroll offset.
- `npm run smoke:native` exited 1 with 12/13 passing. The menu contains `Share` and the test omits it. The unchanged baseline gave the same result. The test and menu remain unchanged.
- `node scripts/smoke-reader-fsat-package.mjs --keep` exited 0. The local unsigned arm64 build used the installed Electron distribution and stock icon. It read a synthetic report through the unpacked fsat module and refused a hard-linked report. Three separate copies refused reads with a missing, damaged or incompatible binding. The fixture checks found no returned private path or report content in these failures.
- With the same unsigned bundle, `npm run smoke:package` passed the Web startup check on every attempt. The first run exited 1 after six native groups. The settings test timed out waiting for a simulated credential save. No root cause was confirmed. A temporary launcher added `--use-mock-keychain` to the executable arguments. That run completed all 18 groups but exited 1 because macOS failed to capture the search details window. A fresh profile with the same launcher passed all 18 groups and screenshot checks, exit 0. No assertions, timeouts, source files or bundle contents changed. The default AppKit reader and development reader produced the same viewport comparisons and epochs (3, 5, 7).
- The coordinator retained redacted results and screenshot digests in `pm-r2-native-final.json` in the item 8 audit directory. The packaged run also produced `test-results/appkit-package/result.json`. Earlier screenshots in this document belong to earlier runs.
- The tests used synthetic sources and disposable profiles. They do not establish real Keychain access, real Obsidian behavior, a user's reading experience, physical keyboard or VoiceOver support, or signed distribution. File identity checks end at the application's last observation. Another process can resolve a path later. The independent verdict is recorded separately in the item 8 audit.
