# TheRSS UI Authority and Verification

## Required Authority Order

1. Current user decision and approved scope.
2. `AGENTS.md`.
3. `PRODUCT.md` and `GOALS.md` for product/user-visible behavior.
4. `docs/DEVELOPMENT_WORKFLOW.md` and the task's `CHANGE_CONTRACT.md`.
5. `docs/DESIGN.md`, `docs/ENGINEERING_PRACTICES.md`, relevant ADRs, typed contracts, tests, and current rendered evidence.
6. `skills/therss-ui-improvement/SKILL.md`.
7. Referenced Apple principles and installed upstream taste guidance.

When sources disagree, prefer executable behavior, typed state, tests, current screenshots, and the higher authority. Record any contract change before editing acceptance tests.

## Product Invariants

- TheRSS is a single-user, local-first academic discovery desktop application.
- The product surfaces are 今日, 周报, 发现, 资料库, 统计 and 设置, with one reading pane and one search field. None of them is a marketing section.
- Compact list-detail scanning, per-source outcomes, provenance, cancellation, retry, and confirmation-gated writes are intentional.
- SQLite owns operational state. Renderer code receives typed preload data and no filesystem, process, database, or secret access.
- Source and model content is untrusted and evidence-bounded.

## UI Change Gate

For every non-trivial or user-visible change:

- record Feature Intake and product fit;
- build a deterministic prototype when interaction uncertainty exists;
- freeze RED tests, keyboard path, viewport/appearance matrix, rollback, and stop condition;
- implement the smallest slice with existing patterns;
- verify focused tests, `npm run check:architecture`, `npm run check`, relevant Electron E2E, and fresh rendered evidence;
- separately review accessibility, privacy, dependencies, diff scope, and evidence semantics.

## Current Stack

- Electron + Vite + TypeScript owns the application lifecycle and typed services.
- One React interface with its own entry, CSS variables, components, bundled font, Material Symbols and one copy module for each language. Follow [ADR 0014](../../../docs/decisions/0014-single-web-interface.md) and the [specification](../../../docs/UNIFIED_UI_SPEC.md).
- Electron main owns the system menu, folder pickers and confirmations.
- The interface preserves provenance, keyboard navigation, light and dark themes, forced colors, reduced motion and bounded feedback.

Treat a new design system, animation library, font, icon family, or styling framework as a dependency and architecture decision, not as visual polish.
