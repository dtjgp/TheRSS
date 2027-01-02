// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ReportNote } from '../../../../shared/reportReader'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { libraryCopy, readerCopy, readingCopy, TAB_NAMES } from '../copy/common'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { edition, FIRST, note, paper, SECOND, TICKET } from '../today/today.testSupport'
import { PaperPane, type PaperPaneProps } from './PaperPane'
import type { DetailSubject } from './subject'

// These files belong to other steps, which replace the placeholders.
function about(name: string) {
  return function Tab({ subject }: { readonly subject: DetailSubject }) {
    return <p>{`${name} of ${subject.kind === 'report' ? subject.paper.arxivId : ''}`}</p>
  }
}
vi.mock('./relations/RelationsTab', () => ({ RelationsTab: about('Relations') }))
vi.mock('./notes/NotesTab', () => ({ NotesTab: about('Notes') }))
vi.mock('./analysis/AnalysisTab', () => ({ AnalysisTab: about('Analysis') }))

const base: PaperPaneProps = {
  view: { phase: 'open', paper: paper(FIRST), note: note(FIRST) },
  result: edition(),
  subject: {
    kind: 'report',
    ticket: { scope: 'src_one', epoch: 1 },
    edition: edition(),
    paper: paper(FIRST),
    reportTicket: TICKET,
    detail: null
  },
  previous: null,
  next: SECOND,
  focusMode: false,
  onToggleFocus: vi.fn(),
  onClose: vi.fn(),
  onOpen: vi.fn(),
  onRetry: vi.fn(),
  onReload: vi.fn(),
  onReading: vi.fn()
}

const show = (props: Partial<PaperPaneProps> = {}) => {
  const all = { ...base, ...props }
  const reader = new FakeReader()
  reader.mark({ [FIRST]: { read: true } })
  const view = renderWithServices(<PaperPane {...all} />, fakeApi(reader))
  return {
    ...view,
    reader,
    user: userEvent.setup(),
    update: (next: Partial<PaperPaneProps>) => view.rerender(<PaperPane {...all} {...next} />)
  }
}
const withNote = (body: string, extra: Partial<PaperPaneProps> = {}) =>
  show({ view: { phase: 'open', paper: paper(FIRST), note: note(FIRST, { body }) }, ...extra })

describe('the reading tab', () => {
  it.each([
    ['missing', '这篇论文还没有本地笔记。'],
    ['mismatch', '找到的笔记不能确认属于这篇论文，因此没有显示。'],
    ['ambiguous', '找到的笔记不能确认属于这篇论文，因此没有显示。'],
    ['unavailable', '笔记暂时读不到。'],
    ['disabled', '笔记关联已关闭。']
  ] as const)('explains a note that is %s', (status, message) => {
    const missing: ReportNote = { status, arxivId: FIRST, body: 'Not shown', level: null }
    show({ view: { phase: 'open', paper: paper(FIRST), note: missing } })
    expect(screen.getByText(message)).toBeVisible()
    expect(screen.queryByText('Not shown')).toBeNull()
  })

  it('explains a paper without note information or summary', () => {
    show({ view: { phase: 'open', paper: paper(FIRST, { reason: '' }), note: null } })
    expect(screen.getByText('这篇论文还没有本地笔记。')).toBeVisible()
    expect(screen.getByText('这一期没有提供速览。')).toBeVisible()
    expect(screen.queryByRole('navigation', { name: readerCopy.contents })).toBeNull()
  })

  it('drops a first heading that repeats the paper title and keeps another one', () => {
    const { unmount } = withNote(`#  Paper   ${FIRST}\n\nText of the note`)
    expect(screen.getAllByText(`Paper ${FIRST}`)).toHaveLength(1)
    expect(screen.getByText('Text of the note')).toBeVisible()
    unmount()
    withNote('# Another heading\n\nText')
    expect(screen.getByRole('heading', { name: 'Another heading' })).toBeVisible()
  })

  it('lists the summary and the second-level headings and moves to them', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const { user } = withNote(
      '## Method\n\nA\n\n### Detail\n\n## Method\n\n## `Code` [x](https://x.example)'
    )
    const contents = within(screen.getByRole('navigation', { name: readerCopy.contents }))
    expect(contents.getAllByRole('button').map((entry) => entry.textContent)).toEqual([
      readingCopy.summary,
      'Method',
      'Method',
      'Code x'
    ])
    await user.click(contents.getAllByRole('button')[2]!)
    expect(screen.getAllByRole('heading', { name: 'Method' })[1]).toHaveFocus()
    expect(scroll).toHaveBeenCalledOnce()
    await user.click(contents.getAllByRole('button')[0]!)
    expect(screen.getByRole('heading', { name: readingCopy.summary })).toHaveFocus()
  })

  it('shows the source of formulas in the contents', () => {
    withNote('## 代价 $w_i$ 和 **最优 $x^*$**\n\n## 乘积 \\(2*3*5%\\)')
    const contents = screen.getByRole('navigation', { name: readerCopy.contents })
    expect(within(contents).getAllByRole('button')[1]).toHaveTextContent('代价 $w_i$ 和 最优 $x^*$')
    expect(within(contents).getAllByRole('button')[2]).toHaveTextContent('乘积 \\(2*3*5%\\)')
    expect(contents.querySelector('math')).toBeNull()
    expect(document.querySelectorAll('h3 math')).toHaveLength(2)
  })

  it('has one limit for the formulas of the summary, the headings and the text', () => {
    const many = (count: number) => '$x$ '.repeat(count)
    show({
      view: {
        phase: 'open',
        paper: paper(FIRST, { reason: many(500) }),
        note: note(FIRST, { body: `## ${many(400)}\n`.repeat(8) })
      }
    })
    expect(document.querySelectorAll('math')).toHaveLength(2_000)
    expect(document.querySelectorAll('.tr-contents *').length).toBeLessThan(12)
  })

  it('shows no contents for a note without second-level headings', () => {
    withNote('Text\n\n### Only a detail')
    expect(screen.queryByRole('navigation', { name: readerCopy.contents })).toBeNull()
  })

  it('keeps the provenance closed and leaves unknown values out', () => {
    const { container } = show({
      view: { phase: 'open', paper: paper(FIRST, { score: null }), note: null }
    })
    const details = container.querySelector('details')!
    expect(details.open).toBe(false)
    expect(details).toHaveTextContent('文件格式JSON')
    expect(details).not.toHaveTextContent('评分')
    expect(details).not.toHaveTextContent('笔记等级')
  })

  it('shows untrusted text and links as plain text', () => {
    const { container } = withNote(
      '<script>window.bad = 1</script>\n\n[Link](https://evil.example/)'
    )
    expect(screen.getByText('<script>window.bad = 1</script>')).toBeVisible()
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('.tr-article a')).toBeNull()
  })
})

describe('the states of one paper', () => {
  it('keeps the title while loading and after a failure', async () => {
    const onRetry = vi.fn()
    const { user, update } = show({ view: { phase: 'loading', paper: paper(FIRST) }, onRetry })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(FIRST)
    expect(screen.getByText(readerCopy.loadingPaper)).toBeVisible()
    update({ view: { phase: 'failed', paper: paper(FIRST) } })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(FIRST)
    expect(screen.getByText(readerCopy.paperFailed)).toBeVisible()
    await user.click(screen.getByRole('button', { name: readerCopy.retry }))
    expect(onRetry).toHaveBeenCalledOnce()
  })
})

describe('the tabs', () => {
  it('uses one tab stop, arrows, Home and End', async () => {
    const { user } = show()
    const tab = (id: keyof typeof TAB_NAMES) => screen.getByRole('tab', { name: TAB_NAMES[id] })
    await user.click(tab('reading'))
    await user.keyboard('{ArrowRight}')
    expect(tab('relations')).toHaveFocus()
    expect(tab('relations')).toHaveAttribute('aria-selected', 'true')
    expect(tab('reading')).toHaveAttribute('tabindex', '-1')
    expect(screen.getByRole('tabpanel')).toHaveTextContent(/^Relations of 2601\.00001$/u)
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(tab('analysis')).toHaveFocus()
    await user.keyboard('{Home}')
    expect(tab('reading')).toHaveFocus()
    await user.keyboard('{End}x')
    expect(tab('analysis')).toHaveFocus()
  })

  it('starts another paper at the first tab', async () => {
    const { user, update } = show()
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.notes }))
    update({ view: { phase: 'open', paper: paper(SECOND), note: null } })
    // The tabs are rendered again for each paper.
    const reading = () => screen.getByRole('tab', { name: TAB_NAMES.reading })
    expect(reading()).toHaveAttribute('aria-selected', 'true')
    // Returning to the first paper is another paper too.
    update({})
    expect(reading()).toHaveAttribute('aria-selected', 'true')
  })
})

describe('the toolbar', () => {
  it('steps through the papers and keeps the focus on the button', async () => {
    const onOpen = vi.fn()
    const { user, update } = show({ onOpen })
    expect(screen.getByRole('button', { name: readerCopy.previous })).toBeDisabled()
    const next = screen.getByRole('button', { name: readerCopy.next })
    await user.click(next)
    expect(onOpen).toHaveBeenCalledWith(SECOND)
    update({
      view: { phase: 'open', paper: paper(SECOND), note: null },
      previous: FIRST,
      next: '2601.00003'
    })
    expect(next).toHaveFocus()
    await user.click(screen.getByRole('button', { name: readerCopy.previous }))
    expect(onOpen).toHaveBeenLastCalledWith(FIRST)
    // The button that was used is now at the end of the list and cannot keep the focus.
    update({ previous: null })
    update({ view: { phase: 'open', paper: paper('2601.00004'), note: null } })
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  })

  it('saves, marks and opens the original address', async () => {
    const { user, reader } = show()
    // Nothing is known yet, and that is not the same as “not saved”.
    const unknown = screen.getByRole('button', { name: libraryCopy.unknownMarks.saved })
    expect(unknown).toBeDisabled()
    expect(unknown).not.toHaveAttribute('aria-pressed')
    await act(flush)
    await user.click(screen.getByRole('button', { name: '收藏' }))
    expect(reader.library.change.last.args).toMatchObject({
      origin: { kind: 'report', ticket: TICKET, arxivId: FIRST },
      mark: 'saved',
      value: true
    })
    expect(screen.getByRole('link', { name: readerCopy.openOriginal })).toHaveAttribute(
      'href',
      `https://arxiv.org/abs/${FIRST}`
    )
    const more = screen.getByRole('button', { name: readerCopy.more })
    await user.click(more)
    await user.click(screen.getByRole('menuitem', { name: readerCopy.markUnread }))
    expect(reader.marks(FIRST)).toMatchObject({ read: false, saved: true })
    expect(more).toHaveFocus()
    await user.click(screen.getByRole('button', { name: '取消收藏' }))
    expect(reader.marks(FIRST).saved).toBe(false)
    await user.click(more)
    await user.click(screen.getByRole('menuitem', { name: readerCopy.markRead }))
    expect(reader.marks(FIRST).read).toBe(true)
  })
})
