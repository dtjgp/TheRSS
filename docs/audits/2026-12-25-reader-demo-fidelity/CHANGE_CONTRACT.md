# TheRSS 三栏阅读与研究关联 · Demo 1:1 界面还原 Change Contract

- **Date**: 2026-12-25
- **Workspace**: a local worktree outside this repository (preserved dirty/untracked baseline from Plan B + POST-QA3, `HEAD = 9c4fa372dd8c1fe53e844173ca6a41ae78cb90d3`)
- **Visual Baseline**: `TheRSS-Reader.html`, kept outside this repository (SHA-256 `036b74977b66fe2029db845a7215900e66e25cf28d3a7356bdbc6d284afa14b2`)
- **Authority**: the decision of the user after the trial on 2026-12-25: change the interface to match the accepted Demo as closely as possible, `AGENTS.md`, `PRODUCT.md`, `docs/DEVELOPMENT_WORKFLOW.md`, `docs/decisions/0011-complete-appkit-interface.md`, `docs/decisions/0013-restricted-reader-html-surface.md`, `docs/audits/2026-12-24-reader-b/CHANGE_CONTRACT.md`, `POST-QA3.md`, `skills/therss-ui-improvement/SKILL.md`.

## 1. Feature Intake & Observed Product Problem

- **Observed Problem**: Earlier Plan B and POST-QA3 records document the existing functional, storage, and security integration (with the pre-existing `Share` context-menu discrepancy in `smoke:native` and human UX/keyboard/VoiceOver sign-off remaining open). Those historical checks do not establish visual fidelity: on both default macOS AppKit and the React compatibility fallback (`THERSS_UI=web`), the current Paper Reader UI diverges severely from the accepted Demo:
  1. The global `Discover / Saved / Data Analytics / Sources` sidebar and top window toolbar remain visible when Paper Reader is open, causing double navigation chrome and wasting ~150px vertically on stacked headers, path strips, and format/filter bars.
  2. Visual hierarchy, Chinese typography, airy light-blue misty-mountain left column (`x=0..220`), middle column (`x=220..546`) with 5-day calendar pill strip, status dots, segmented filter, selected blue card, and bottom footer, and right column (`x=546..1360`) with single compact `46px` toolbar, `30px` article title, blue `+ 加入项目` CTA, underline tabs (`阅读 / 研究关联 / 摘记`), radial Bézier violet/teal research graph with zoom/reset & insight card, and `摘记` composer were not restored.
- **Verification Separation**: This round treats all visual fidelity, regression, full-gate, E2E, AppKit/native smoke, and isolated two-window checks as **pending until freshly executed after our edits**. Independent read-only QA and the user's manual UX / physical keyboard / VoiceOver acceptance remain separate post-delivery gates and will not be claimed here.
- **Product Fit**: Keeps Paper Reader opt-in (`enabled: false` by default), read-only, isolated per source scope, and leaves Discover, Saved, Data Analytics, Sources, Settings, Local Search, and Daily Papers untouched outside Paper Reader.
- **Design Read & Approved Dials (`therss-ui-improvement`)**:
  - `Existing local-first research desktop for one expert user; quiet editorial/native utility; targeted evolution; native AppKit controls + narrow restricted WKWebView (ADR 0013) with declarative React/CSS fallback; DESIGN_VARIANCE 3 / MOTION_INTENSITY 2 / VISUAL_DENSITY 7.`
  - **Adopt**: Demo's 3-pane geometry (`220px` + `326px` + flex, `46px` right toolbar), airy blue misty-mountain sidebar palette & dark-mode adaptation, Chinese editorial typography, compact non-cluttered above-the-fold reading hierarchy, radial Bézier research graph with explicit evidence labels, keyboard and reduced-motion/contrast support.
  - **Adapt**: Replace Demo's synthetic sample tags/authors/illustrations/offline preset Q&A with truthful real-data presentation; move low-frequency source path/format/module settings into discoverable Settings/More entries while keeping source changes, root replacement confirmation, security refusals, errors, and Retry prominently visible; keep native macOS traffic lights in AppKit instead of fake HTML traffic dots.
  - **Reject**: External CSS/JS frameworks, icon/font packages, WebView JS bridges, fake preset AI Q&A pretending to be a connected LLM, fabricated authors/diagrams/metrics, or bundling Demo HTML/data into production.
  - **Decision-Needed**: None blocking UI restoration; data-contract additions (e.g., author extraction, research-log weekly Markdown format compatibility, per-date cached status) are documented separately for PM coordination without blocking UI work.

## 2. Capability Contract & Boundaries

- **Scope**:
  - Default macOS AppKit shell takeover (`src/main/appkit/presenter.ts`, `discover.ts`, `reportReader*.ts`, `presentation.ts`, `native/appkit/*`) + React compatibility shell takeover (`src/renderer/src/App.tsx`, `DiscoverView.tsx`, `ReportReader*.tsx`, `styles/reader.css`) + shared presentation/graph/HTML builder (`src/shared/readerDocument.ts`, `src/shared/readerGraph.ts`, `src/shared/readerWorkspace.ts`) + corresponding tests & audit records.
  - Zero changes to `src/core/integrations/reportReader*`, `src/core/storage/*`, `src/main/readerService.ts`, `src/shared/reportReader.ts`, `src/shared/readerState.ts`, `src/preload/index.ts`, `package.json` dependencies, or `TheRSS-Reader.html`.
- **Security & Containment Invariants (ADR 0011 + ADR 0013)**:
  - `TRReaderHtmlView` stays non-persistent, `allowsContentJavaScript = NO`, zero script message handlers / user scripts, deny-all CSP (`default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';`), `loadHTMLString:baseURL:nil` only, strict `isTrustedReaderHtmlDocument` validation, and complete plain-text fallback.
  - React fallback remains pure declarative JSX with zero `dangerouslySetInnerHTML` and non-navigable source Markdown URLs.
  - All POST-QA3 invariants preserved: opt-in default off, replacement-root confirmation, `configGeneration` / `cacheEpoch` staleness guards, committed-read-failure retry without re-submitting, concurrent write lock across view switches, missing-target recovery & Back history, cross-source isolation, and zero-JS native scroll restoration.
- **Truthful Data Gaps (Documented for PM Coordination)**:
  1. `ReportPaper` does not carry `authors` — UI renders `arXiv:<id>` / priority / score / `sourceDate` truthfully without fabricating author names.
  2. Real papers do not carry vector hero diagrams — Reading tab renders `⚡ 技术速览` (from `paper.reason`), `🎯 与我研究的关联` (from real graph/project/note metadata), `查看完整笔记 →` / `展开完整笔记`, and complete verified L1/L2 Markdown note without fabricating diagrams.
  3. `ReportReaderResult.dates` lists available dates without pre-loading non-active dates' statuses — colored date-pill dots reflect observed statuses of visited dates in the current source scope (cleared on source switch), with zero speculative background reads.
  4. Offline preset Q&A box from the Demo is omitted in production to avoid impersonating a connected LLM; an honest evidence boundary footer is displayed instead.
  5. Research-log weekly Markdown format compatibility from the temporary real-data trial is NOT assumed present in `src/core/integrations/reportReader*` and is logged as a separate core-data follow-up item for PM.

## 3. Frozen Acceptance Contract & Stop Condition

- **Visual Fidelity Gate**: Side-by-side comparison of Reference Demo, Before, and After (both AppKit and React) at `1360×848` (default reading, expanded full note, weekly review, research graph selected node, notes tab, dark mode) plus wide (`1520×920`) and narrow (`820×720`) viewports, with measured divider coordinates (`x≈220`, `x≈546`), toolbar height (`≈46px`), diff analysis, and explicit accounting of OS chrome/antialiasing/data differences.
- **Automated & Interactive Gates**:
  - Focused RED/GREEN tests for new AppKit/React reader layout, chrome takeover, graph zoom/selection, date strip, project sidebar, notes composer, and narrow/dark responsiveness.
  - `npm run check` (architecture `<= 800` lines, prettier, eslint, typecheck, `test:native-fsat`, `test:coverage` >= 80% all 4 dimensions, `test:appkit` >= 80% all 4 dimensions, `build`).
  - `npm run test:e2e` (all Playwright Electron specs).
  - `npm run smoke:appkit` (18/18 native AppKit workflow groups + 21/21 component containment groups).
  - `npm run smoke:native` (recording the known pre-existing `Share` menu baseline discrepancy separately).
  - Isolated two-window settings/reader interaction probe.
- **Rollback**: Disable Paper Reader in Settings (`enabled: false`), or restore modified/added files from the saved pre-edit baseline backups without touching pre-existing reader-b work, git history, or user data.
