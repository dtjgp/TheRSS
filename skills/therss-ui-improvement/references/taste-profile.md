# TheRSS Taste Profile

Scope: the adopt, adapt and reject lists. The [unified interface specification](../../../docs/UNIFIED_UI_SPEC.md), which the user approved on 2026-12-27, has the design values and overrides this file.

## Translation Boundary

The upstream skill explicitly treats dashboards, dense product UI, data tables, and multi-step product UI as out of scope. TheRSS belongs to that class. Use only its redesign/audit, state, accessibility, dependency, and restraint guidance; do not apply its marketing-page pre-flight matrix wholesale.

## Design Read

`Local-first research desktop for one expert user; flat and quiet; targeted evolution; project-owned components; high information density with restrained feedback motion.`

## Adopt

- Infer product context and audience before proposing aesthetics.
- Audit before redesign; preserve information architecture, brand tokens, keyboard paths, accessibility wins, and analytics/test identifiers.
- Prefer targeted evolution and stop when the demonstrated problem is solved.
- Verify dependencies before imports and keep one coherent component/design system.
- Design truthful loading, empty, error, canceling, partial, stopped, and terminal states.
- Use semantic HTML, visible focus, readable counts, explicit narrow behavior, and restrained card/elevation usage.
- Prefer browser interaction and scrolling. Animate opacity and background only when it communicates hierarchy, feedback, or state; respect reduced motion and clean up effects.
- Re-read visible product copy and reject invented precision or decorative pseudo-data.

## Adapt

| Upstream rule                     | TheRSS translation                                                                                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One accent color                  | One accent may coexist with separate error and saved colors. There is no color for each page.                                                              |
| Long lists need another component | Dense research lists remain valid; improve grouping, selection, truncation, and detail disclosure without converting them to marketing cards or carousels. |
| No progress bars with tracks      | Native progress is correct when it truthfully represents completed sources; the ban applies only to decorative comparison graphics.                        |
| Avoid status dots                 | Keep markers only when they encode real source/run state and have non-color text/ARIA equivalents.                                                         |
| No pure black/white               | The light and dark tokens of the specification are authoritative; review contrast instead of banning values.                                               |
| One theme per page                | The whole window uses one theme: light, dark or the one of the system.                                                                                     |
| Use real imagery                  | Product UI does not require imagery. Add only an approved brand or empty-state asset with source, license, alt text, and package review.                   |

## Reject

- Landing-page hero, logo-wall, testimonial, pricing, CTA, AIDA, bento, marquee, scroll-hijack, and social-proof mandates.
- Automatic Tailwind, Motion, GSAP, Three.js, shadcn, Fluent, Carbon, Radix, font, or icon installation.
- Global em-dash/en-dash rewriting or any mutation of source-provided text.
- Synthetic "organic" names, avatars, metrics, counts, source outcomes, or timing presented as real.
- Mandatory generated photography or external placeholder images inside the desktop application.
- Replacing the accessible sidebar or list-detail workspace because a different layout looks more novel.
- Treating visual variety as higher priority than provenance, scan speed, failure recovery, or keyboard consistency.

## Installed Upstream Pin

- Installed outside this repository, as a skill of the user
- Frontmatter name: `design-taste-frontend`
- Source commit: `ccbc15639c97057cbfcf32ecebc38ef716e4bb37`
- SHA-256: `aa194351b246b8b4799099d4ed7b033d29eab6e6e3d58d8d2172978be7b3ec89`

Do not silently update the pin. Re-audit upstream changes before replacement.
