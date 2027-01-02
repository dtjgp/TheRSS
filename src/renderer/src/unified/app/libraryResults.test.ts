import { describe, expect, it } from 'vitest'
import type { ChangeRefusal, LibraryChange, OnWork, Project } from '../../../../shared/library'
import { libraryCopy } from '../copy/common'
import { uuid } from './fakeLibrary.testSupport'
import { PAPER } from './library.testSupport'
import { doneText, refusalText, resultAfterLoss, type ReadAgain } from './libraryResults'

const project: Project = { id: uuid(1), name: 'Edge', count: 0 }
const { id: projectId } = project
const work: OnWork = { key: PAPER, origin: { kind: 'work' } }
const fromReport: OnWork = {
  key: PAPER,
  origin: { kind: 'report', ticket: 't', arxivId: '1', report: 'daily', date: '2026-12-20' }
}
const note = { id: uuid(2), text: 'Old', createdAt: null, updatedAt: null }
const create = (name: string, first: OnWork | null = null): LibraryChange => ({
  kind: 'create-project',
  projectId,
  name,
  first
})
const rename: LibraryChange = { kind: 'rename-project', projectId, name: ' Radio ' }
const remove: LibraryChange = { kind: 'delete-project', projectId }
const member: LibraryChange = { kind: 'member', ...work, projectId, value: true }
const add: LibraryChange = { kind: 'add-note', ...work, noteId: note.id, text: 'New' }
const edit: LibraryChange = {
  kind: 'edit-note',
  ...work,
  noteId: note.id,
  expected: 'Old',
  text: 'New'
}
const removeNote: LibraryChange = {
  kind: 'delete-note',
  ...work,
  noteId: note.id,
  expected: 'Old'
}

/** What the library says after a write whose reply was lost, and what that proves. */
describe('after a lost reply', () => {
  const now = (extra: Partial<ReadAgain>): ReadAgain => ({
    state: null,
    projects: null,
    notes: null,
    ...extra
  })
  it.each<[string, LibraryChange, Partial<ReadAgain>, string]>([
    ['a created project exists', create('Edge'), { projects: [project] }, 'done'],
    [
      'another project has the name',
      create('EDGE'),
      { projects: [{ ...project, id: uuid(3) }] },
      'unknown'
    ],
    ['no project was created', create('Edge'), { projects: [] }, 'unknown'],
    ['it has the new name', rename, { projects: [{ ...project, name: 'Radio' }] }, 'done'],
    ['it has the old name', rename, { projects: [project] }, 'failed'],
    ['the project is gone', rename, { projects: [] }, 'missing'],
    ['it was deleted', remove, { projects: [] }, 'done'],
    ['it still exists', remove, { projects: [project] }, 'failed'],
    ['the note is there', add, { notes: [note] }, 'done'],
    ['the note is not there', add, { notes: [] }, 'unknown'],
    ['the note has the new text', edit, { notes: [{ ...note, text: 'New' }] }, 'done'],
    ['the note has the old text', edit, { notes: [note] }, 'failed'],
    ['the note has another text', edit, { notes: [{ ...note, text: 'Other' }] }, 'conflict'],
    ['the note is gone', edit, { notes: [] }, 'missing'],
    ['the note was removed', removeNote, { notes: [] }, 'done'],
    ['the note is still there', removeNote, { notes: [note] }, 'failed'],
    ['it was changed instead', removeNote, { notes: [{ ...note, text: 'Other' }] }, 'conflict'],
    ['the work is unknown', member, {}, 'failed']
  ])('%s', (_name, change, extra, wanted) => {
    const result = resultAfterLoss(change, now(extra))
    if (result === 'unknown') return expect(result).toBe(wanted)
    expect(result.result === 'refused' ? result.reason : result.result).toBe(wanted)
    if (result.result === 'done') expect(result.changeId).toBeNull()
  })
})

describe('the words', () => {
  const { refused } = libraryCopy
  const text = (change: LibraryChange, reason: ChangeRefusal, projects: Project[] | null = null) =>
    refusalText(change, { result: 'refused', reason, works: [], projects, notes: null })

  it.each<[LibraryChange, ChangeRefusal, string | null]>([
    [member, 'unchanged', null],
    [member, 'dismissed', refused.dismissed],
    [rename, 'duplicate', refused.duplicate],
    [edit, 'conflict', refused.conflict],
    [add, 'limit', refused.noteLimit],
    [{ ...add, text: 'x'.repeat(4_001) }, 'limit', refused.noteLength],
    [create('x'.repeat(200)), 'limit', refused.nameLimit],
    [member, 'limit', refused.projectLimit],
    [create('Edge', work), 'limit', refused.projectLimit],
    [member, 'missing', refused.missingProject],
    [create('Edge', fromReport), 'missing', refused.missingReport],
    [create('Edge', work), 'missing', refused.missingWork],
    [removeNote, 'missing', refused.missingWork],
    [add, 'missing', refused.missingNoteWork]
  ])('%o refused as %s', (change, reason, wanted) => {
    expect(text(change, reason)).toBe(wanted)
  })

  it('blame the work and not the project when the project is still there', () => {
    expect(text({ ...member, ...fromReport }, 'missing', [project])).toBe(refused.missingReport)
  })

  it('have the name that a created project has now, and else the one that was sent', () => {
    expect(doneText(create(' Edge '), () => 'Radio')).toBe(libraryCopy.projectCreated('Radio'))
    expect(doneText(create(' Edge '), () => '')).toBe(libraryCopy.projectCreated('Edge'))
  })

  it('name the project', () => {
    const names = () => 'Edge'
    expect(doneText(member, names)).toBe('已加入 Edge')
    expect(doneText({ ...member, value: false }, names)).toBe('已从 Edge 移除')
    expect(doneText(remove, names)).toBe('已删除项目 Edge，论文没有删除')
  })
})
