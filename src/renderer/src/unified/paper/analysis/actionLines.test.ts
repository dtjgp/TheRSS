import { describe, expect, it } from 'vitest'
import { edition, paper, SCOPE, TICKET } from '../../today/today.testSupport'
import type { DetailSubject, ResearchItem } from '../subject'
import { createActionLines, lineKey } from './actionLines'
import { ITEM, keyOf } from './analysis.testSupport'

describe('the name of a line', () => {
  const item = (extra: object): DetailSubject => ({
    kind: 'item',
    sessionId: null,
    item: { id: 'row-1', source: 'github', kind: 'repository', ...extra } as unknown as ResearchItem
  })
  const report = (arxivId: string): DetailSubject => ({
    ...{ kind: 'report', ticket: { scope: SCOPE, epoch: 1 }, edition: edition() },
    ...{ paper: paper(arxivId), detail: null, reportTicket: TICKET }
  })

  it('is the work when it is known', () => {
    expect(lineKey(report('2601.00001'))).toBe(keyOf(ITEM))
    expect(lineKey({ kind: 'work', key: keyOf(ITEM), entry: null })).toBe(keyOf(ITEM))
  })

  it('is the number or the row when nobody can name the work', () => {
    // arXiv never issued this number.
    expect(lineKey(report('2613.00001'))).toBe('2613.00001')
    const url = 'https://arxiv.org/abs/2601.00001v2'
    expect(lineKey(item({ source: 'arxiv', kind: 'paper', url }))).toBe('2601.00001v2')
    expect(lineKey(item({ url: 'https://example.org/one' }))).toBe('row-1')
  })

  it('does not exist for an analysis alone', () => {
    expect(lineKey({ kind: 'analysis', state: {} as never })).toBeNull()
  })
})

describe('a line that several places show', () => {
  const lines = () => createActionLines({ notify: () => false })
  const text = (known: ReturnType<typeof lines>) => known.getSnapshot().get('one')?.()

  it('stays until the last of them is closed', () => {
    const known = lines()
    const [first, second] = [known.show('one'), known.show('one')]
    known.tell('one', () => 'Failed', 1)
    first()
    expect(text(known)).toBe('Failed')
    second()
    expect(text(known)).toBeUndefined()
    expect(known.put('one', () => 'Late', 2)).toBe(false)
  })

  it('has the text of the newest action, whichever ends first', () => {
    const known = lines()
    known.show('one')
    known.tell('one', () => 'Newer', 2)
    known.tell('one', () => 'Older', 1)
    known.clear('one', 1)
    expect(text(known)).toBe('Newer')
    known.clear('one', 3)
    expect(text(known)).toBeUndefined()
  })

  it('is not used without an object, nor when the message bar has it', () => {
    const known = lines()
    known.show('one')
    known.tell(null, () => 'Nowhere', 1)
    expect(known.getSnapshot().size).toBe(0)
    const told = createActionLines({ notify: () => true })
    told.show('one')
    told.tell('one', () => 'In the bar', 1)
    expect(told.getSnapshot().size).toBe(0)
  })
})
