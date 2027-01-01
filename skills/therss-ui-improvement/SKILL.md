---
name: therss-ui-improvement
description: Build, audit or improve the unified React interface of TheRSS under its project contracts. Not for marketing or landing pages.
---

# TheRSS UI Improvement

Apply external taste guidance only after translating it through TheRSS's product and engineering contracts.

## The Interface

TheRSS has one interface. Its visual authority is the
[unified interface specification](../../docs/UNIFIED_UI_SPEC.md), with
[ADR 0014](../../docs/decisions/0014-single-web-interface.md) and the active milestone contract. Version 0.7.0
removed the earlier interfaces. Do not bring back their code, styles or controls, and do not add a switch.

- Take colors, sizes, spacing, widths and states from the specification. Do not infer them from the old
  styles, system controls or an upstream design system.
- Use project CSS variables and components, the bundled `App UI Sans` font, `PingFang SC` for Chinese,
  individual Material Symbols SVG files and the letter-r icon. Do not mix in another icon family.
- Write interface text in Chinese and English through the two copy modules. Keep source text unchanged.
- Do not add gradients, glow, sparkle icons, decorative waves or superfluous cards.
- If the specification has no answer, record the proposed value in the change contract and update the
  specification in the same change.

## Authority

Use this order:

1. Current user decision and approved change contract.
2. Repository `AGENTS.md`, `PRODUCT.md`, `GOALS.md`, `docs/DEVELOPMENT_WORKFLOW.md`, architecture/security rules, tests, and live artifacts.
3. This project skill.
4. External Apple and taste guidance as advisory references, translated through this skill.

Never let an upstream aesthetic rule weaken evidence fidelity, semantic state, keyboard behavior, accessibility, security, storage/IPC boundaries, or a frozen acceptance test.

Read [project authority](references/project-authority.md) for interface work. The [Apple design adaptation](references/apple-design.md) and the [taste profile](references/taste-profile.md) supply general principles for state, feedback and restraint; the specification overrides them. Consult [decision gates](references/decision-gates.md) when a proposal would change an accepted durable policy; routine work within the accepted choices does not reopen them.

Current user instructions outrank skill guidance, and prior authorization persists. If an actual missing decision blocks a slice, finish independent authorized work and make the remaining proposal reviewable. Identify/link the exact SKILL.md and quote the instruction causing a pause; distinguish a real requirement from an interpretation.

## Default Design Read

Treat TheRSS as an existing local-first research desktop for one expert user. Preserve the compact list-detail workflow. Use the flat, quiet language in the specification, and prefer targeted evolution over broad redesign. The specification has the values; there are no separate dial values.

## Workflow

1. Inspect the current Git status and preserve unrelated or concurrent work.
2. Read the nearest source and tests plus the governing product/workflow files required by `AGENTS.md`.
3. State the user problem and the current design read. Do not start with an aesthetic preference.
4. Inspect the affected tokens, layout, content/evidence states, keyboard path, and relevant viewport/appearance cases. Scale the audit to the user problem.
5. Classify the upstream rules material to this slice as `adopt`, `adapt`, `reject`, or `decision-needed`; reuse the recorded decisions.
6. For a non-trivial change, create or revise the task change contract and freeze acceptance. Obtain only decisions that are genuinely missing for the proposed scope; already accepted choices remain usable.
7. Implement the smallest authorized slice. Behavior changes follow contract-driven RED/GREEN TDD; mechanical corrections use the project quick path.
8. Verify focused tests, architecture/full checks, relevant Electron E2E, fresh rendered states, accessibility preferences (forced colors and increased contrast), reduced motion, narrow/wide viewports, and diff scope in proportion to the change.

## Non-Negotiable Project Overrides

- Preserve external titles, quotations, metadata, punctuation, provenance, counts, and evidence states. Never rewrite them to satisfy an aesthetic ban.
- Never invent realistic-looking metrics, source outcomes, elapsed time, confidence, or research claims. Synthetic fixtures must be explicitly marked and deterministic.
- Retain distinct complete, partial, no-result, failed, canceled, blocked, and stale states.
- The separate error and saved colors may coexist with the one accent.
- Dense research lists, native progress elements, tables, compact metadata, and status markers are allowed when they communicate real product structure.
- Do not install Tailwind, Motion, GSAP, a design system, a font, an icon family, or image assets without an explicit accepted scope and dependency/security review. The accepted scope for the unified interface is the font, icons and product icon listed in the M1 contract, and nothing more.
- No remote HTML, third-party tracking, or generated imagery enters the application merely because an upstream design recipe recommends it.

## Output Contract

For a non-trivial proposal, report the relevant items before implementation:

- observed product problem;
- design read;
- preserve/retire inventory;
- adopted, adapted, rejected, and decision-needed rules;
- proposed slice, verifier, rollback, and untouched boundaries.

After implementation, report changed files, applicable RED/GREEN and required gates, rendered/accessibility evidence, residual risks, and checks not run. Keep simple changes concise. Once the required checks pass, continue to closeout unless a new change, failure, or unresolved concern warrants more verification.
