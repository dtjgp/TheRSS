import { expect, it } from 'vitest'
import { detailCopy } from '../../copy/detail'
import { readingCopy } from '../../copy/common'
import { edition, FIRST, note, paper, SECOND } from '../../today/today.testSupport'
import { plainText } from './plainText'

const copy = detailCopy.plainText
const state = { arxivId: FIRST, bookmarked: false, read: false }

it('has every part in its order and the last line of the note', () => {
  const body = '# Note\n\nUses $x^2$.\n\nThe last line.'
  const text = plainText({
    result: edition({
      ...{ kind: 'weekly', body: 'The whole report', coverageStart: '2026-12-14' },
      ...{ coverageEnd: '2026-12-20', note: note(FIRST, { body, projects: ['PILOT', 'KV'] }) }
    }),
    paper: paper(FIRST, { title: 'A title', sourceDate: '2026-12-17', related: ['2512.00009'] }),
    state: { ...state, projects: ['PILOT'], notes: ['old $y$', '[x] new\nline'] }
  })
  const parts = [
    'A title',
    `arXiv ${FIRST}`,
    copy.score(8),
    copy.edition(true, '2026-12-20'),
    copy.coverage('2026-12-14', '2026-12-20'),
    copy.source('2026-12-17'),
    copy.reason,
    'Synthetic reason',
    copy.note,
    body,
    copy.projects,
    'PILOT',
    'KV',
    copy.ownNotes,
    '[x] new\nline',
    'old $y$'
  ]
  const places = parts.reduce<number[]>(
    (found, part) => [...found, text.indexOf(part, found.at(-1) ?? 0)],
    []
  )
  expect(places).not.toContain(-1)
  expect(text.match(/PILOT/gu)).toHaveLength(1)
  expect(text).not.toContain('The whole report')
  expect(text).not.toContain('2512.00009')
})

it('gives the note as it was read, with every blank character', () => {
  const body = '    if x:\n        run()\t\n'
  const text = plainText({
    result: edition({ note: note(FIRST, { body }) }),
    paper: paper(FIRST),
    state: { ...state, projects: ['PILOT'], notes: ['  own\t\n'] }
  })
  expect(text).toContain(`\n\n${copy.note}\n\n${body}\n\n${copy.projects}\n\n`)
  expect(text.endsWith(`${copy.ownNotes}\n\n  own\t\n`)).toBe(true)
})

it('takes a blank note for a missing one', () => {
  const blank = note(FIRST, { body: ' \n\t' })
  expect(
    plainText({ result: edition({ note: blank }), paper: paper(FIRST), state: null })
  ).toContain(`${copy.note}\n\n${readingCopy.missingNote(blank).message}`)
})

it('does not take the note of another paper', () => {
  const text = plainText({
    result: edition({
      note: note(SECOND, { body: 'Foreign note', projects: ['Foreign project'] })
    }),
    paper: paper(FIRST),
    state: undefined
  })
  expect(text).not.toContain('Foreign')
  expect(text).toContain(readingCopy.missingNote(undefined).message)
  expect(text).toContain(copy.noProjects)
})

it('states what is missing instead of leaving it out', () => {
  const text = plainText({
    result: edition({ note: { ...note(FIRST), status: 'missing', body: '', level: null } }),
    paper: paper(FIRST, { reason: null, score: null }),
    state: undefined
  })
  const { message } = readingCopy.missingNote({
    ...note(FIRST),
    ...{ status: 'missing', body: '', level: null }
  })
  for (const part of [copy.noReason, message, copy.noProjects, copy.noOwnNotes])
    expect(text).toContain(part)
  expect(plainText({ result: edition(), paper: paper(FIRST), state: null })).toContain(
    copy.unknownState
  )
})
