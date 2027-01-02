# TheRSS Taste Decision Gates

Use this reference when a proposal would change a durable product policy. A1-A9
were accepted on 2026-08-28; see the decision log in
`docs/audits/2026-08-28-taste-skill-integration/CHANGE_CONTRACT.md` (repository-root
relative path). The table below
has the current choices. Apply them within the current authorized task.

Reopen only the affected choice when the current request proposes a different
policy or new surface. Present the concrete change, options, recommendation, and
default behavior; continue work that does not depend on the missing decision.
Current user decisions can amend this register without another confirmation.

## Current choices (2026-12-27)

The user approved them together with the unified interface.

| Gate              | Choice                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------ |
| D1 visual profile | The values in `docs/UNIFIED_UI_SPEC.md`; no dial values                                                                  |
| D2 dependencies   | No new visual dependency; project-owned CSS and components. One narrowly justified library only after a technical spike  |
| D3 typography     | Self-hosted `App UI Sans` for Latin text, system `PingFang SC` for Chinese                                               |
| D4 color          | One accent plus separate error and saved colors; no color per page; every state has a cue without color                  |
| D5 layout         | Five-item navigation, list and right-hand reading pane; change one surface only after a prototype proves better scanning |
| D6 motion         | Short CSS state changes only; stopped for reduced motion                                                                 |
| D7 icons          | Individual Material Symbols SVG files; no second family                                                                  |
| D8 text           | Normal product punctuation; source-provided and evidence-bearing text is never rewritten                                 |
| D9 imagery        | No generated or product photography and no remote images inside the application                                          |

The choices of 2026-08-28 for the earlier interfaces are in the decision log above and in the Git history. They no
longer apply.

## Current Task Slice

Use the current user request and its accepted change contract to choose the
next slice. Preserve completed work and deliberately deferred items. Finish the
current authorized slice and its required verification before proposing an
unrelated renderer change; do not treat an old option list as a live backlog.
