# ADR 0015: Library identity and merge rules

- Status: Accepted; implemented in milestone M3 ([M3 contract](../audits/2026-12-27-unified-ui/M3_CONTRACT.md)). The old interface that it names was removed in version 0.7.0; its tables stay.
- Date: 2026-12-27
- Scope authority: the user approved the plan, including its merge rules, on 2026-12-27 ([approved plan](../audits/2026-12-27-unified-ui/PLAN_DRAFT.md), section 5).

## Context

Saved items and Paper Reader bookmarks describe overlapping papers with different identities:

- Saved stores a source record from any source. An arXiv identifier can include a version, and stored analyses and promotion receipts reference the row, with cascading deletion.
- Paper Reader stores a version-less arXiv identifier inside one report-folder scope, with read state, projects and notes, but no title or link.

Moving a report folder changes its scope, so existing bookmarks and notes stop appearing even though they remain stored. Saved shows only the latest 100 records. The two sets cannot be merged by copying one table into the other.

## Decision

### Identity

1. The library key is a **work key**. When a validated arXiv identifier exists, the key is that identifier without its version. Otherwise it is the existing item ID.
2. Different versions of one arXiv paper link to one work. Each version keeps its own item row, analyses and source hash. An analysis is never relabeled as evidence for another version.
3. A Hugging Face paper joins an arXiv work only when its identifier passes arXiv identifier validation. Similar titles are not sufficient.
4. A report-folder scope is provenance, not identity. The library shows content from all scopes and records which scope supplied it.

### Merge

1. Add new tables only. The merge does not modify, move or delete existing rows, because deletion can cascade to analyses and receipts.
2. Take the union of saved state, projects and notes. A work is saved when either side saved it. Remove only exact duplicates and keep the contributing scopes of notes and project memberships.
3. Store saved, to-read, read and dismissed as separate states:
   - the old `viewed` state does not mean read;
   - an unread paper is not added to the to-read list; only an explicit user action adds it;
   - if one side saved a work and the other dismissed it, the work stays saved and is not dismissed. This rule applies to the first merge, and to one takeover that contains both a new save and a new dismissal;
   - afterwards, saved and dismissed are independent. Dismissing a saved work hides it and keeps its saved, to-read, project, note and analysis records. Restoring it brings them back.
4. A bookmark without a title takes one from a linked item or a readable report. If neither exists, show the arXiv identifier and "标题未知". Do not drop the record and do not invent a title.
5. Migration must not truncate merged data. The old rows keep their limits of 20 projects and 20 notes. In the new interface a work can have 100 projects and 200 notes; merged data above a limit stays, and only additions stop.
6. The library pages through all records. It must not silently cap the list.

### Migration

Two different operations touch the old tables. Keep them separate in code and in tests:

- **Migration** reads the old rows and fills the new tables. It never modifies, moves or deletes an old row.
- **Transition writes** happen later, when the user changes something in the new interface. They are normal user edits. They update the new tables and, in the same transaction, the old fields that still have a matching meaning.

Migration rules:

1. Back up the database, then create and fill the tables in one transaction.
2. Compare the counts of saved items, notes, projects and analyses before and after. The expected result accounts for merged duplicates explicitly; an unexplained difference rolls back the transaction.
3. Running the migration again must produce the same result.
4. Keep the old tables beyond M5; removing them needs a separate decision.

### Questions that the M3 contract resolves

The [M3 contract](../audits/2026-12-27-unified-ui/M3_CONTRACT.md), section 9, answers both questions. The first version (2026-12-28) synchronized both directions, including deletions. Review round 1 found cases that lost notes, and the coordinator then chose the simpler rule below. Round 2 kept that rule and corrected undo, bad old rows and provenance. Round 3, the last one, requested changes again (`CHANGES_REQUESTED`, four medium findings). They were corrected with the text of the reviewer, and the coordinator then approved the freeze of the contract. The reviewer did not approve it, and there is no round 4. Step M3-A1 has started.

1. **Resynchronization.** The old interface stays usable and does not write the new tables. How does the new interface detect and apply edits made there after migration, without undoing newer edits made in the new interface? Repeating the initial union is not sufficient, because it would restore removed records.
2. **Results over the old limits.** Merged data can exceed what the old tables and readers accept: 20 projects and 20 notes for each paper, and 5,000 papers for each source. How do transition writes avoid truncating or overwriting old data, and what does the user see when a change cannot be represented in the old interface?

**Answer 1: only additions come back (contract 9.4).** The new tables keep a baseline: the last old value that was read or written for each item and each Reader row. A difference from the baseline is a new edit in the old interface.

- These edits come back: save, mark as read, dismiss, restore, a new project membership and a new note. A rewritten note comes back as a new note, and the original stays.
- These edits do not change the library: remove from saved, mark as unread, remove from a project and delete a note.
- Notes are compared by their text and number of copies, not by their order. A copy is added only when the old row gained one and the library has fewer copies than that row. When several folders gain the same text in one takeover, the app adds the largest number that one folder needs, not the sum.
- Ending a dismissal returns every version to its earlier state. This is the only case in which a takeover changes old rows.

_Reason._ Applying a deletion or a rewrite needs the origin of every note and membership. The reviewed rules for that lost a note after a simple reorder. Two-way deletion helps only a user who goes back to the old interface, edits there and returns, and milestone M5 removes that interface. A takeover that never deletes cannot lose library content, so a bad old row can also be skipped safely.

_Cost._ Content that is deleted while back in the old interface is still in the library after the return. The user must delete it again there.

**Answer 2: values that do not fit (contract 9.5).** Setting a value writes one old place; clearing it writes all old places. When an old row or folder has no room, or no old place exists, only the new tables change. A full row stops additions, not clearing or rewriting. Nothing is truncated. The app does not warn at each write; the M3 report and the notes for M5-1 list what the old interface cannot show.

**Undo (contract 9.6).** The main process keeps only the latest undoable write and the exact earlier values of the fields that it wrote. The app forgets this write when a new undoable write replaces it, when a takeover finds any edit in the old interface, when another process has written the database, or, for a mark, when the content of a version of that work was replaced, even if the earlier content came back later. A later undo then changes nothing and says so. This forgets more than necessary, which is acceptable because both interfaces are seldom used at the same time.

**Bad old rows (contract 9.3 and 9.4).** A row that cannot be read stops the first migration before the backup and before any table exists. The error gives a category and a count, never content. If such a row appears later, the app skips it, does not write to it and shows how many rows were skipped. The library stays usable. After the row is repaired, the copies of a note up to the last valid baseline and the project names in that baseline do not come back because of the repair. Copies above the baseline and other project names come back. A row without a valid baseline counts as an empty baseline. The saved, read and dismissed marks of the repaired row do not come back, because the user can have removed them in the meantime. _Costs:_ a mark that was added in the old interface while the row was bad does not come back. A note or a project membership that the user deleted from another folder can appear again, because the app reads the independent addition of the repaired row for the first time.

**Provenance (contract 9.2).** Each note and each project membership keeps the set of report folders that supplied it. The set only grows and never takes part in a deletion or a comparison. The origin of a saved mark is not stored separately; the migration backup and the baseline show it.

**Who can open the library (contract 9.1).** Before M5-1, only the isolated trial and the automated tests with a temporary data directory migrate a database. The default interface and packaged builds do not. Another unpackaged start of the unified interface shows a static notice before any database is opened. In an allowed start, the main process opens or migrates the library at the first call that needs it, and every related read or write waits for that. These checks prevent accidental use of the real database. They do not protect against a program of the same user that deliberately replaces files between two checks; milestone M2 accepted the same limit.

The M3 acceptance tests must include: an edit in the old interface after migration, a return to the new interface, a repeated migration after both sides changed, and a merged result over each limit.

## Alternatives considered

- **Use the item ID for everything.** Rejected: report papers have no item, and versions would stay split.
- **Use the versioned arXiv identifier.** Rejected: Paper Reader never stored a version, so its records could not be matched.
- **Synchronize deletions and rewrites from the old interface.** Rejected after review: it needs the origin of every value, and its cost is not justified for an interface that M5 removes.
- **Rewrite the existing tables in place.** Rejected: it risks cascading deletion and prevents the previous version from reading its data.

## Consequences

- Repeated versions appear as one entry, saved items beyond the first 100 become visible again, and bookmarks from different report folders appear together.
- To-read state and notes on search results have no place in the old interface. After a rollback they are not visible there, but remain in the new tables.
- An older version (`f2e891e`, a commit of the local history before the merge, not in the public repository) opened, read and changed a migrated synthetic database in a throwaway prototype, and the MCP answers did not change. The rules and tables changed after that prototype, so the product code must pass the same test again (D8). It has not been tested with real data; using a copy of the user's database needs separate consent.
- The old tables keep only the last value. If the old interface changes a value and changes it back between two takeovers, the new interface cannot see it.

## Rollback

Close the unified interface; the old interface continues to read the old tables. If migration fails, the transaction restores the previous state. A backup that was completed remains available; a migration that stops at a bad row makes no backup.
