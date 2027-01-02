# Engineering Practices

## Purpose

TheRSS applies published Google engineering-practice principles in a form suitable for a single-maintainer open-source project. This is a project policy, not a claim that Google provides one universal project-management template.

## Source principles

- Google states that code review should improve overall code health while allowing progress: <https://google.github.io/eng-practices/review/reviewer/standard.html>
- Google recommends small, self-contained changes, related tests in the same change, and a continuously working build: <https://google.github.io/eng-practices/review/developer/small-cls.html>
- Google review guidance covers design, functionality, complexity, testing, naming, documentation, and context: <https://google.github.io/eng-practices/review/reviewer/looking-for.html>

## TheRSS operating model

### Canonical change workflow

All non-trivial features, refactors, migrations, security-boundary changes, and user-visible work
follow [`DEVELOPMENT_WORKFLOW.md`](DEVELOPMENT_WORKFLOW.md). The reusable contract is
[`templates/CHANGE_CONTRACT.md`](templates/CHANGE_CONTRACT.md). The workflow makes product fit,
uncertainty, acceptance intent, implementation scope, independent review, and evidence closeout
explicit before work can be called complete.

### Design before broad implementation

Cross-cutting features require a short design document or Architecture Decision Record containing:

- context and user outcome;
- goals and non-goals;
- alternatives considered;
- interfaces and data ownership;
- security/privacy implications;
- failure, migration, rollback, and observability;
- test and launch plan.

### Small changes

- One change should deliver one coherent behavior and its tests.
- Refactoring is separated from feature behavior when separation improves reviewability.
- Generated lock files and mechanical scaffolding are identified explicitly.
- Every commit keeps the app buildable and the deterministic test suite runnable.
- Owned `.ts` and `.tsx` files under `src/`, including tests, stay at or below 800 lines. Generated
  declarations are excluded. A temporary exception requires a reviewed ADR with an owner, reason,
  narrower target, and removal verifier.

### Review standard

A change is acceptable when it measurably improves the product/codebase and passes its relevant gates. Perfection is not required, but known correctness, security, evidence, or data-loss defects cannot be deferred as polish.

Independent review is a separate diff pass after implementation, not a continuation of the coding
stream. It checks contract fit, accidental scope growth, test weakening, boundary changes, migration
and rollback behavior, and user/data impact. The reviewer may be another agent or a fresh human
pass, but findings and resolutions must be recorded.

### Quality gates

| Gate                            |               Per change |  Release |
| ------------------------------- | -----------------------: | -------: |
| Formatting/lint                 |                 Required | Required |
| Type checking                   |                 Required | Required |
| Relevant unit/integration tests |                 Required | Required |
| Architecture/source-size policy |                 Required | Required |
| Global coverage >= 80%          |                Monitored | Required |
| Critical E2E                    |        When flow changes | Required |
| Dependency audit                | When dependencies change | Required |
| Security review                 |    When boundary changes | Required |
| Package/smoke/update validation |   When packaging changes | Required |

### Planning and status

- `GOALS.md` defines durable objective, verifier, and stop condition.
- `task_plan.md` tracks active execution and errors.
- `docs/ROADMAP.md` records milestones and exit gates.
- `docs/REQUIREMENTS_TRACEABILITY.md` prevents partial work from being called complete.
- ADRs under `docs/decisions/` preserve consequential technical choices.

### Incident and bug practice

- Reproduce first with a failing test or inspectable artifact.
- Fix the smallest root cause.
- Add regression coverage.
- Record user/data impact and rollback requirements.
- Use a short blameless incident note for data loss, security exposure, broken updates, or repeated source failures.

## Interface verification

ADR 0014 governs the interface. Its component tests run in Vitest, and its Playwright suites start the
application with synthetic reports and disposable data. New code must meet the 80% coverage limits.

A desktop test needs `THERSS_E2E_FIXTURES=1` and its own `--user-data-dir` below the temporary folder of the
system. An incomplete start is refused. A start from the source without marks shows only a notice page; use
`npm run trial:unified` during development.

Text checks: `copy/chinese.test.ts` reads the components and the Chinese texts, the types make both languages
complete, and `e2e/unified-language-*.spec.ts` looks for the other language in the window.

Automated tests do not replace manual keyboard, Chinese input and VoiceOver acceptance. Never use fixture
analysis or promotion receipts as evidence of a live source, model or vault operation.

### Earlier interfaces

Version 0.7.0 removed the earlier interfaces. `scripts/old-interfaces.mjs` has the fixed list of their files,
names and contents. `npm run check` applies it to the source, including files that Git does not track, and
`node scripts/check-package.mjs --old-interfaces` applies it to the packages. An exception needs a path, a
name, a purpose and a count. The list cannot find a page that was rewritten, so a review of a new entry point
or page load must look for one.

### Checks that show windows

On a local Mac, Playwright tests keep their windows off the screen and do not take the focus
(`scripts/quiet-tests.mjs`). `smoke:package`, `smoke:credentials` and `smoke:test-package` show windows, show
system messages or need the real focus. By default they refuse to run and end with exit code 3. Run them with
`THERSS_TEST_WINDOWS=visible`, and only at a time that the user has agreed to. Only `CI=true` and `CI=1` count
as CI. A quiet run refuses `ELECTRON_OVERRIDE_DIST_PATH`, `THERSS_E2E_EXECUTABLE` and every application that is
not the Electron of the repository.

`npm run smoke:package` starts the default package of this build, also with the values that selected an earlier
interface, and the same page must appear each time. It uses test marks and a disposable data folder, so it
does not prove a normal start. `scripts/run-visible-checks.mjs` runs the visible checks of the packages in one
run and stops at the first required failure.

`npx playwright test -c playwright.measure.config.ts` measures the start, the opening of the library and the
search with synthetic data. Build first. It is not a part of the release gate.
