# ADR 0013: Restricted in-app HTML surface for the Paper Reader

- Status: Superseded by [ADR 0014](0014-single-web-interface.md), which inherits the rule that source scripts never execute. Version 0.7.0 does not contain this surface.
- Date: 2026-12-24
- Superseded on: 2027-01-01, when milestone M5-1 was accepted. The text below is history.
- Scope authority: Owner explicitly accepted the three-pane HTML reader and on-demand research graph design (`docs/audits/2026-12-24-reader-b/CHANGE_CONTRACT.md`) for production development inside TheRSS.

## Context

ADR 0011 establishes that the supported macOS working interface renders with source-owned AppKit views and forbids a general Chromium/React Web shell. The new Paper Reader needs to render complete daily/weekly digests, verified L1/L2 Markdown notes (with multi-column tables, display/inline formulas, headings, and provenance grids), and a deterministic research relationship graph with high typographic clarity in both light and dark appearances.

Replacing the desktop shell with a Web view would violate ADR 0011 and regress native navigation, menus, sheets, IME, and accessibility. Conversely, rendering only plain `NSTextView` attributed strings cannot reproduce the accepted editorial layout or vector relationship graph.

## Decision

Amend ADR 0011 with a single, narrow exception strictly scoped to the read-only detail content pane of the in-app Paper Reader (`kind: 'readerHtml'`):

1. **Native AppKit owns the entire shell and all interactive state**: sidebar, split views, date picker, daily/weekly switcher, paper list, filters, tab switcher, bookmark/read toggles, note editor, project tags, settings, dialogs, focus, and keyboard navigation remain AppKit controls.
2. **Restricted passive `WKWebView` containment**:
   - Instantiated with `[WKWebsiteDataStore nonPersistentDataStore]` (no cookies, cache, or persistent storage).
   - JavaScript is disabled (`defaultWebpagePreferences.allowsContentJavaScript = NO`, `preferences.javaScriptCanOpenWindowsAutomatically = NO`).
   - Zero `WKUserContentController` user scripts and zero script message handlers (no privileged bridge).
   - Loaded exclusively via `loadHTMLString:baseURL:nil` with no `file://` access.
   - `WKNavigationDelegate` cancels all navigation actions and responses outside the single initial `about:blank` document load; `WKUIDelegate` denies new windows, popups, panels, and modal dialogs.
3. **Trusted escaped document generation with deny-all CSP**:
   - Electron main / presenter generates the HTML document from parsed, strictly HTML-escaped plain text and bounded deterministic inline SVG.
   - Untrusted report or note content is never interpolated as raw HTML; hostile tags, event handlers, and non-HTTPS schemes render strictly as literal text.
   - Every generated document embeds `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';">`.
4. **Typed native controls for all actions & plain-text fallback**:
   - All user actions (switching tabs, selecting graph nodes, jumping to related papers or source dates, navigating back, editing notes/projects, toggling read/bookmark, opening external arXiv links or Obsidian) go through typed AppKit controls and validated main-process boundaries.
   - A plain-text fallback (`NSTextView` via `TRResearchText`) remains available in the reader, and the explicit `THERSS_UI=web` React compatibility route renders the same typed data declaratively without `dangerouslySetInnerHTML`.

## Non-goals and boundaries

- No other workspace (Discover, Saved, Data Analytics, Sources, Settings, local search, promotion/inbox modals, or record windows) may use `readerHtml` or `WKWebView`.
- No external CSS/JS libraries, remote fonts, remote images, or network fetches are permitted in `readerHtml`.
- No arbitrary HTML or user-provided SVG from local Markdown files is ever rendered unescaped.

## Verification and rollback

- Component containment verified in `scripts/smoke-appkit-controls.mjs` (`THERSS_NATIVE_SCREENSHOTS=0`) on macOS 27.3.1 (26C91), arm64 (21 component groups passed, exit 0):
  - **RED** (before `readerHtml.mm` / WebKit link): failed with `AssertionError: readerHtml must mount TRReaderHtmlView` (`actual: 'TRNode'`).
  - **GREEN** (with `TRReaderHtmlView` + `TRRestrictedContentController`): confirmed non-persistent `WKWebsiteDataStore`, `allowsContentJavaScript = NO`, `javaScriptCanOpenWindowsAutomatically = NO`, intercepted script-message-handler and user-script registrations (`userScriptCount = 0`), deny-all CSP `<meta>`, rapid document switching ignoring stale `WKNavigation` callbacks, `WKNavigationDelegate` canceling `https://`, temporary `file://`, and `data:` navigations (`blockedPolicyUrls`), and a fixture-only pre-WebKit entry guard rejecting `javascript:` (`blockedEntryUrls`; production has no `loadRequest:` path and uses `loadHTMLString:baseURL:nil` only).
  - Unit tests in `src/shared/readerDocument.test.ts` separately verify HTML escaping, nested inline formatting, literal fallback for oversized/ragged tables, and absence of active `<a href>` or `<script>` elements in generated production documents. This no-screenshot component run does not replace full end-to-end workflow verification, independent QA review, or human UX acceptance.
- Rollback disables the opt-in Paper Reader in Settings (`enabled: false`, which is the default) or reverts to the unchanged baseline without affecting SQLite Discover, Saved, or Settings data.
