# Reader B integration handoff

The reference is the standalone Demo accepted on 2026-12-24. The local visual reference is `test-results/reader-reference/TheRSS-Reader.html`. Its SHA-256 is `036b74977b66fe2029db845a7215900e66e25cf28d3a7356bdbc6d284afa14b2`. This ignored copy may disappear when end-to-end tests clean their output. Do not bundle the Demo or its content with the app.

## Reading flow

The user can skip configuration or choose a source. Show the effective source and any override. Let the user switch, disconnect and recover from an invalid configuration. Disabling a module stops its reads. Keep saved data on disconnect.

Keep the Discover, Saved, local search and settings routes. The reader opens a dated report and a full verified note. Retain headings, tables, formulas, provenance and explicit evidence for research links. Keep note availability, reading state and citation evidence distinct. Return to the same date, selection, filter, graph node and scroll position. A weekly recommendation can reference an older paper. Show coverage dates separately from the execution time.

## Integration evidence

The integration workspace uses baseline `9c4fa372dd8c1fe53e844173ca6a41ae78cb90d3`. The coordinator compared six storage files and nine report reader files with their respective worktrees. The pre-existing lockfile difference was excluded.

```bash
./node_modules/.bin/vitest run src/shared/readerState.test.ts src/core/storage src/shared/reportReader.test.ts src/core/integrations/reportReader.test.ts src/core/integrations/reportReaderNotes.test.ts
```

This command exited 0 in reader-b with 146 tests passing in 18 files. Tests used disposable databases and synthetic sources. The storage worker also verified a baseline, upgrade, rollback and second upgrade sequence on a temporary database.

## Implementation constraints and remaining checks

- Resolve the source in main. Reject inactive or stale scopes before state access. Omit null directory mappings from queries and validate configured mappings against both schemas. Pass the note-linking preference explicitly.
- The storage implementation currently limits each source to 5,000 papers. Each paper can have 20 project labels of 120 characters and 20 notes of 4,000 characters. Show save failures and preserve unsaved input.
- The weekly JSON schema is local to TheRSS. Weekly Markdown field names were tested on synthetic fixtures only. Do not imply compatibility with a private vault.
- Review containment during concurrent directory changes, handling of short file reads, and note identity when a scan is incomplete.
- Integrated architecture, full checks, end-to-end tests, native smoke tests, independent review and human experience acceptance are pending at this checkpoint.
