# ADR 0014: Single web interface and secret-input boundary

- Status: Accepted; completed. Version 0.6.0 made the unified interface the default, and the source of version 0.7.0 contains no other one. The [stages](#effective-stages) and the rollback below describe the transition; now the way back is to install an earlier version again ([steps](../LOCAL_UPDATE.md#退回上一个版本)).
- Date: 2026-12-27
- Scope authority: the user approved route A and all milestones on 2026-12-27 ([approved plan](../audits/2026-12-27-unified-ui/PLAN_DRAFT.md), sections 3 and 11).
- Supersedes at the M5-1 switch: [ADR 0010](0010-native-glass-material-host.md), [ADR 0011](0011-complete-appkit-interface.md), [ADR 0013](0013-restricted-reader-html-surface.md), and only the default-page and navigation clauses of [ADR 0007](0007-discover-centered-retrieval.md).

## Context

TheRSS currently maintains two interfaces over one validated application API: AppKit presenters and native controls, and a React compatibility route. Each contains two visual styles, one for the main workspaces and one for the Paper Reader. Every feature and correction is therefore implemented and tested twice.

The accepted visual direction is no longer the system appearance. Keeping AppKit would require custom drawing for buttons, lists, fields, tabs and popovers. Retrieval, storage, analysis and vault services do not depend on either interface, and the Playwright suites already exercise the web route.

## Decision

1. Render every page with one React interface in one window. Electron main keeps the system menu, folder pickers, system confirmation dialogs, credential encryption and all filesystem, database, process and network access.
2. Use one navigation: Today, Weekly, Discover, Library and Statistics (今日、周报、发现、资料库、统计), with projects below it and settings at the top right. Today is the first page. A paper always opens in the right-hand reading pane.
3. Build the interface from project-owned CSS variables and small components defined in the [unified interface specification](../UNIFIED_UI_SPEC.md). Do not add a component library or styling framework. The approved font and icons are recorded there with their license evidence.
4. Use Chinese interface text from one copy module. (Extended by milestone M5-0: a second module has the same texts in English, and Chinese stays the default.) Keep paper titles, abstracts, source names, model names, report text and stored provenance in their original language.
5. Do not carry over the separate record window, the separate settings window, liquid glass, or dragging a record to another application. Sharing remains.

### Boundaries that do not change

These rules come from earlier decisions and remain mandatory in the unified interface.

- **No source-script execution.** Report, note, feed and model text is untrusted. Parse it into a bounded document model and render it as declarative React elements. Do not use `dangerouslySetInnerHTML`, remote HTML, remote images or frames. Source URLs in report text do not become navigable links. The content security policy keeps `default-src 'self'` and `script-src 'self'`; it must not gain remote origins, `unsafe-eval` or inline scripts.
- **Preview and confirm before a vault write.** Every llm-wiki write keeps the preview, the system confirmation shown by Electron main, the writer lease and the receipt defined by [ADR 0008](0008-confirmation-gated-llm-wiki-promotion.md). A page cannot supply a vault path or confirm on the user's behalf. Membership stays read-only under [ADR 0012](0012-read-only-llm-wiki-membership.md).
- **Page isolation.** Context isolation and the sandbox stay on, Node integration stays off, and all requests pass through the typed preload API with schema validation. Business rules stay in the shared window application boundary.
- **Retrieval contract.** The 22 retained sources, explicit search action, validated plan, deterministic matching and independent source outcomes in ADR 0007 stay in force.

### Secret-input boundary

ADR 0011 used a native submission path for secrets. The unified interface replaces it with a one-way page submission:

1. The user types a secret in a password field. Its value stays in that form only. It does not enter shared application state, browser storage, the URL, a draft, a log, a diagnostic or a test snapshot.
2. Saving sends the value once through a dedicated typed IPC method. Main validates the sender and length, encrypts the value with `safeStorage`, and stores only ciphertext. If encryption is unavailable, saving fails; plaintext is never stored.
3. The page clears the field after every submission, whether it succeeds or fails.
4. No API returns the secret, a prefix, a suffix, its length or its ciphertext. The page receives only a state such as "saved" or "not set". Replacing a secret means typing a new one; clearing it is a separate action.
5. An explicit connection test of an unsaved draft may send the value once for that request. Main neither stores it nor includes it in the result.
6. Error text shown to the page is a classified message, not a raw provider response.

The page process briefly holds what the user types. This is weaker than a native secure field, and is accepted because the page runs only packaged code, loads no remote content and executes no source script. `qa-security-reviewer` must review the M4 implementation separately. M1 to M3 contain no secret field.

## Effective stages

| Stage                  | Effect                                                                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M1 to M4               | This ADR governs only the unified interface, which opens through a development switch. ADRs 0007, 0010, 0011 and 0013 still govern the default interface and the existing web route.                   |
| M5-1 accepted          | The unified interface becomes the default and the listed ADRs are superseded. `THERSS_UI=appkit` remains as a rollback, governed by ADRs 0011 and 0013 for as long as that code exists.                |
| M5-2 cleanup completed | The old interface code, tests and scripts are removed. Preconditions: M5-1 is complete, the user's trial has passed, and no reason to roll back is unresolved. The user approved this step in advance. |

Until M5-1, the old interface receives only corrections for serious defects.

## Alternatives considered

- **Keep AppKit and redraw all pages.** Rejected: the system-control benefits that justified ADR 0011 are lost, and the web route would still need the same work.
- **Maintain both interfaces.** Rejected as a permanent state because every component is built twice. It is accepted only as the transition.
- **Adopt a Material component library.** Rejected: the design needs a small set of components, and a library adds an upstream design system and a runtime dependency.

## Consequences

- One set of components and end-to-end tests covers the product that is actually used.
- System list and text-control behavior, input methods, VoiceOver and long-list performance must be verified again. Automated tests do not replace the user's manual acceptance at M5-1.
- The AppKit capabilities listed in section 3.3 of the plan must be present before the switch.
- `native/fsat/` stays. It provides safe report-file reads and is unrelated to the interface.

## Rollback

Before M5-1, close the application and remove the development switch. After M5-1 and before M5-2, start with `THERSS_UI=appkit` or revert the switch commit. After M5-2, only reverting the removal commit restores the old interface.
