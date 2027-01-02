import { describe, expect, it } from 'vitest'
import { judgePaperReply } from './paperReply'
import {
  DATES,
  edition,
  failedEdition,
  FIRST,
  note,
  OTHER_SCOPE,
  paper,
  report,
  SCOPE,
  SECOND,
  tokenFor,
  without
} from './today.testSupport'

const judge = (
  reply: Parameters<typeof judgePaperReply>[0]['reply'],
  shown = edition()
): ReturnType<typeof judgePaperReply> =>
  judgePaperReply({ reply, edition: shown, scope: SCOPE, arxivId: FIRST })

const withoutToken = () => without(edition(), 'editionToken')

describe('judgePaperReply', () => {
  it.each(['completed', 'partial'] as const)('opens a paper of a %s edition', (status) => {
    const reply = report(edition({ status, note: note(FIRST) }))
    expect(judge(reply)).toEqual({ kind: 'open', paper: paper(FIRST), note: note(FIRST) })
  })

  it.each(['missing', 'unavailable', 'disabled', 'ambiguous', 'mismatch'] as const)(
    'opens a paper whose note is %s',
    (status) => {
      const linked = note(FIRST, { status, body: '', level: null })
      expect(judge(report(edition({ note: linked })))).toMatchObject({ kind: 'open', note: linked })
    }
  )

  it('opens a paper without note information', () => {
    expect(judge(report(edition()))).toMatchObject({ kind: 'open', note: null })
  })

  it('asks for a configuration check when the reply is from another source', () => {
    expect(judge(report(edition(), { sourceScope: OTHER_SCOPE }))).toEqual({ kind: 'moved' })
    expect(judge(report(null, { moduleEnabled: false, sourceScope: null }))).toEqual({
      kind: 'moved'
    })
  })

  it.each([
    ['another kind', edition({ kind: 'weekly' })],
    ['another date', edition({ date: DATES[1] })],
    ['a damaged file', failedEdition('invalid')],
    ['a deleted file', failedEdition('missing')],
    ['an unreadable file', failedEdition('unavailable')],
    ['an edition without papers', edition({ status: 'no-results', papers: [] })],
    ['a completed edition without papers', edition({ papers: [] })],
    ['a removed paper', edition({ papers: [paper(SECOND)] })],
    ['a note of another paper', edition({ note: note(SECOND) })],
    ['another file version', edition({ editionToken: tokenFor('b') })],
    ['a reply without a token', withoutToken()],
    ['no result', null]
  ])('reports a changed edition for %s', (_name, result) => {
    expect(judge(report(result))).toEqual({ kind: 'changed' })
  })

  it('reports a changed edition when the shown edition has no token', () => {
    expect(judge(report(withoutToken()), withoutToken())).toEqual({ kind: 'changed' })
  })
})
