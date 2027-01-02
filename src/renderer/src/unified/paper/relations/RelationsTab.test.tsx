// @vitest-environment jsdom

import { act, fireEvent, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ReportPaper } from '../../../../../shared/reportReader'
import { arxivKey } from '../../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../../app/services.testSupport'
import { useObservable, useServices } from '../../app/services'
import { detailCopy } from '../../copy/detail'
import { FakeReader, flush, refuse } from '../../today/fakeReader.testSupport'
import { edition, FIRST, note, paper, report, SECOND } from '../../today/today.testSupport'
import type { ReportKind } from '../../today/types'
import { reportSubject, type ItemSubject } from '../subject'
import { RelationsTab } from './RelationsTab'

const copy = detailCopy.relations
const LONG = 'A project with a very long name that does not fit on any card at all'

function Tab({ kind }: { readonly kind: ReportKind }) {
  const services = useServices()
  const snapshot = useObservable(kind === 'weekly' ? services.weekly : services.today)
  if (snapshot.view.phase !== 'edition') return null
  const open = snapshot.paper.phase === 'closed' ? null : snapshot.paper.paper
  const subject = open && reportSubject(snapshot, open)
  return subject && <RelationsTab subject={subject} />
}

interface Case {
  readonly kind?: ReportKind
  readonly first?: Partial<ReportPaper>
  readonly tags?: number
  readonly projects?: readonly string[]
  readonly reader?: FakeReader
}

/** Opens the first of two papers; the second one belongs to the same projects. */
async function show({ kind = 'daily', first, tags = 0, projects = [], reader }: Case = {}) {
  const fake = reader ?? new FakeReader()
  const papers = [paper(FIRST, first), paper(SECOND, { title: 'Second paper' })]
  if (fake.report.auto)
    fake.report.auto = ({ arxivId }) =>
      report(
        edition({
          kind,
          papers,
          ...(arxivId
            ? {
                note: note(arxivId, {
                  tags: Array.from({ length: tags }, (_, index) => `tag ${index + 1}`)
                })
              }
            : {})
        })
      )
  const projectIds = projects.map((name) => fake.library.putProject(name).id)
  for (const arxivId of [FIRST, SECOND])
    fake.library.put(arxivKey(arxivId), { marks: { read: true }, projectIds })
  const view = renderWithServices(<Tab kind={kind} />, fakeApi(fake))
  const page = kind === 'weekly' ? view.services.weekly : view.services.today
  await act(async () => {
    view.services.library.start()
    page.start()
    await flush()
    page.openPaper(FIRST)
    await flush()
  })
  return { ...view, page, reader: fake, user: userEvent.setup() }
}

const list = () => screen.getByRole('list', { name: copy.list })
const rows = () => within(list()).getAllByRole('listitem')
const row = (name: string) => rows().find((entry) => entry.textContent.includes(name))!
const cards = () => [...document.querySelectorAll('.tr-graph-node')]
const selectedCard = () => document.querySelector('.tr-graph-node--selected')
const selectedRow = () => within(list()).getAllByRole('button', { pressed: true })

describe('the graph and its list', () => {
  it('select together, by a press on a card and by the keyboard on a row', async () => {
    const { user } = await show({ projects: ['PILOT'], tags: 2 })
    expect(rows().map((entry) => entry.querySelector('small')!.textContent)).toEqual([
      `${copy.kinds.project} · ${copy.detail.project}`,
      `${copy.kinds.paper} · ${copy.detail.sameProject('PILOT')}`,
      `${copy.kinds.daily} · ${copy.detail.dailyEdition}`,
      `${copy.kinds.tag} · ${copy.detail.tag}`,
      `${copy.kinds.tag} · ${copy.detail.tag}`
    ])
    expect(cards()).toHaveLength(5)
    expect(selectedCard()).toHaveTextContent('PILOT')
    fireEvent.click(cards()[3]!)
    expect(selectedCard()).toHaveTextContent('tag 1')
    expect(selectedRow()).toEqual([within(row('tag 1')).getByRole('button')])
    within(row('Second paper')).getAllByRole('button')[0]!.focus()
    await user.keyboard('{Enter}')
    expect(selectedCard()).toHaveTextContent('Second paper')
    expect(selectedRow()).toHaveLength(1)
  })

  it('gives only the list to a screen reader', async () => {
    await show({ projects: ['PILOT'] })
    expect(document.querySelector('svg.tr-graph')).toHaveAttribute('aria-hidden', 'true')
    expect(document.querySelector('.tr-graph [tabindex], .tr-graph button')).toBeNull()
  })

  it('shows four cards on each side and counts the rest', async () => {
    // The library sorts them by name, so the long one is the fifth.
    const projects = ['1', '2', '3', '4', LONG]
    const { user } = await show({ projects, tags: 6 })
    expect(cards()).toHaveLength(8)
    // Five projects and one paper on the left, the edition and six tags on the right.
    expect(screen.getByText(copy.more(2))).toBeVisible()
    expect(screen.getByText(copy.more(3))).toBeVisible()
    expect(rows()).toHaveLength(13)
    expect(row(LONG)).toBeVisible()
    await user.click(within(row(LONG)).getAllByRole('button')[0]!)
    expect(selectedCard()).toBeNull()
  })

  it('cuts a long name on its card only', async () => {
    await show({ projects: [LONG] })
    expect(cards()[0]!.textContent).toMatch(/…$/u)
    expect(row(LONG)).toBeVisible()
  })

  it('says when there may be more', async () => {
    const { unmount } = await show({ tags: 15 })
    expect(screen.queryByText(copy.limit(16))).toBeNull()
    unmount()
    await show({ tags: 16 })
    expect(screen.getByText(copy.limit(16))).toBeVisible()
  })

  it('zooms between 60 and 160 percent', async () => {
    const { user } = await show({ projects: ['PILOT'] })
    const scale = () =>
      Number(/scale\(([\d.]+)\)/u.exec(document.querySelector('.tr-graph > g')!.outerHTML)![1])
    const press = async (name: string) => user.click(screen.getByRole('button', { name }))
    for (const wanted of [1.2, 1.4, 1.6]) {
      await press(copy.zoomIn)
      expect(scale()).toBeCloseTo(wanted)
    }
    expect(screen.getByRole('button', { name: copy.zoomIn })).toBeDisabled()
    // The pressed button takes no focus any more, so the keyboard goes on with the other one.
    expect(screen.getByRole('button', { name: copy.zoomOut })).toHaveFocus()
    for (const wanted of [1.4, 1.2, 1, 0.8, 0.6]) {
      await press(copy.zoomOut)
      expect(scale()).toBeCloseTo(wanted)
    }
    expect(screen.getByRole('button', { name: copy.zoomOut })).toBeDisabled()
    expect(screen.getByRole('button', { name: copy.zoomIn })).toHaveFocus()
  })
})

describe('the magnified graph', () => {
  it('is as large as its content inside its own scroll area, with the controls beside it', async () => {
    const { user } = await show({ projects: ['PILOT'], tags: 6 })
    const scroller = document.querySelector('.tr-graph-scroll')!
    const graph = scroller.querySelector('svg')!
    expect(graph).toHaveAttribute('width', '100%')
    for (let press = 0; press < 3; press++)
      await user.click(screen.getByRole('button', { name: copy.zoomIn }))
    expect(graph).toHaveAttribute('width', '160%')
    // Every card of both sides is inside of what can be scrolled to.
    const [, , width, height] = graph.getAttribute('viewBox')!.split(' ').map(Number)
    for (const card of graph.querySelectorAll('rect')) {
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(
        (name) => Number(card.getAttribute(name)) * 1.6
      )
      expect(x).toBeGreaterThanOrEqual(0)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(x! + w!).toBeLessThanOrEqual(width!)
      expect(y! + h!).toBeLessThanOrEqual(height!)
    }
    expect(scroller).not.toContainElement(screen.getByRole('button', { name: copy.zoomIn }))
    expect(scroller).not.toContainElement(screen.getByText(copy.more(3)))
  })

  it('keeps its middle where it was', async () => {
    const { user } = await show({ projects: ['PILOT'] })
    const scroller = document.querySelector('.tr-graph-scroll')!
    const zoom = () => parseInt(scroller.querySelector('svg')!.getAttribute('width')!, 10) / 100
    const press = async (name: string) => user.click(screen.getByRole('button', { name }))
    vi.spyOn(scroller, 'clientWidth', 'get').mockReturnValue(500)
    vi.spyOn(scroller, 'clientHeight', 'get').mockReturnValue(200)
    vi.spyOn(scroller, 'scrollWidth', 'get').mockImplementation(() => 500 * zoom())
    vi.spyOn(scroller, 'scrollHeight', 'get').mockImplementation(() => 200 * zoom())
    await press(copy.zoomIn)
    expect([scroller.scrollLeft, scroller.scrollTop]).toEqual([50, 20])
    scroller.scrollLeft = 100
    await press(copy.zoomIn)
    // The point at 350 of 600 is now at 408 of 700.
    expect(Math.round(scroller.scrollLeft)).toBe(158)
  })
})

describe('opening', () => {
  it('names the target and the place on every button', async () => {
    await show({ first: { related: ['2512.00009'] }, projects: ['PILOT'] })
    const names = screen
      .getAllByRole('button', { name: new RegExp(`^${copy.open}`, 'u') })
      .map((entry) => entry.textContent)
    expect(names).toEqual([
      copy.openProject('PILOT'),
      copy.openSource('arXiv 2512.00009'),
      copy.openPaper('Second paper')
    ])
    expect(new Set(names).size).toBe(3)
  })

  it('shows a paper of this edition in the same reader', async () => {
    const { user, page } = await show({ projects: ['PILOT'] })
    await user.click(
      within(row('Second paper')).getByRole('button', { name: copy.openPaper('Second paper') })
    )
    expect(page.getSnapshot().paper).toMatchObject({ paper: { arxivId: SECOND } })
  })

  it('shows the original of any other paper', async () => {
    const { user } = await show({ first: { related: ['2512.00009'] } })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await user.click(
      within(row('2512.00009')).getByRole('button', { name: copy.openSource('arXiv 2512.00009') })
    )
    expect(open.mock.calls[0]![0]).toMatch(/arxiv\.org\/abs\/2512\.00009$/u)
    open.mockRestore()
  })

  it('leads from a weekly paper to its daily edition', async () => {
    const { user, services } = await show({ kind: 'weekly', first: { sourceDate: '2026-12-17' } })
    const go = vi.spyOn(services.today, 'openEdition').mockReturnValue()
    await user.click(
      within(row(copy.detail.source)).getByRole('button', { name: copy.openDaily('12月17日') })
    )
    expect(go).toHaveBeenCalledWith('2026-12-17', FIRST)
    const own = within(row(copy.detail.weeklyEdition)).getAllByRole('button')
    expect(own).toHaveLength(1)
    expect(own[0]).toHaveAttribute('aria-pressed')
  })

  it('has no source daily when the weekly does not name one', async () => {
    await show({ kind: 'weekly', projects: ['PILOT'] })
    expect(list()).not.toHaveTextContent(copy.detail.source)
  })
})

describe('states without relations', () => {
  it('says that there is none, also when only the edition is known', async () => {
    await show()
    expect(screen.getByRole('heading', { name: copy.empty.heading })).toBeVisible()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('explains unknown projects and does not claim that there is none', async () => {
    const reader = new FakeReader()
    const { library } = reader
    library.states.auto = refuse
    const { user } = await show({ reader, projects: ['PILOT'] })
    expect(screen.getByText(copy.stateFailed)).toBeVisible()
    expect(screen.queryByText(copy.empty.heading)).toBeNull()
    library.states.auto = (keys) => library.reply(keys.map(library.stateOf))
    await user.click(screen.getByRole('button', { name: copy.retry }))
    expect(await screen.findByRole('list', { name: copy.list })).toHaveTextContent('PILOT')
    expect(screen.queryByText(copy.stateFailed)).toBeNull()
  })

  it('says that the papers of a project could not be read, and reads them again', async () => {
    const reader = new FakeReader()
    const { library } = reader
    const { auto } = library.list
    library.list.auto = refuse
    const { user } = await show({ reader, projects: ['PILOT'] })
    expect(screen.getByText(copy.stateFailed)).toBeVisible()
    library.list.auto = auto
    await user.click(screen.getByRole('button', { name: copy.retry }))
    await act(flush)
    expect(screen.getByRole('list', { name: copy.list })).toHaveTextContent('PILOT')
  })

  it('waits for the note of the paper, and can read a failed paper again', async () => {
    const { page, reader, user } = await show({ projects: ['PILOT'], tags: 1 })
    reader.report.auto = null
    act(() => page.openPaper(SECOND))
    expect(screen.getByText(copy.loadingPaper)).toBeVisible()
    reader.report.auto = refuse
    await act(async () => {
      reader.report.last.fail()
      await flush()
      await flush()
    })
    expect(screen.getByText(copy.paperFailed)).toBeVisible()
    const before = reader.report.count
    await user.click(screen.getByRole('button', { name: copy.retry }))
    expect(reader.report.count).toBe(before + 1)
  })

  it('gives the reason for an item whose work nobody can name', () => {
    const subject = { kind: 'item', item: {}, sessionId: null } as unknown as ItemSubject
    renderWithServices(<RelationsTab subject={subject} />)
    expect(screen.getByText(copy.noWork)).toBeVisible()
  })
})

describe('R15: the papers of the projects', () => {
  const failing = async () => {
    const reader = new FakeReader()
    const answer = reader.library.list.auto!
    reader.library.list.auto = refuse
    return { answer, ...(await show({ reader, projects: ['PILOT'] })) }
  }
  const retry = () => screen.getByRole('button', { name: copy.retry })

  it('are read again by every press of “retry”, and an older try changes nothing', async () => {
    const { user, reader, services, answer } = await failing()
    const { list: reads } = reader.library
    const before = reads.count
    await user.click(retry())
    await act(flush)
    expect(reads.count).toBeGreaterThan(before)
    expect(retry()).toBeVisible()
    reads.auto = null
    await user.click(retry())
    await act(flush)
    const waiting = reads.last
    // Another process changed something, so the next try begins while this one is open.
    reads.auto = answer
    reader.library.changeOutside()
    await act(async () => {
      services.library.focused()
      await flush()
    })
    expect(list()).toHaveTextContent('PILOT')
    waiting.fail()
    await act(flush)
    expect(screen.queryByText(copy.stateFailed)).toBeNull()
    expect(list()).toHaveTextContent('PILOT')
  })

  it('are read again when a list is too old or has expired, but not without end', async () => {
    const reader = new FakeReader()
    const { library } = reader
    const answer = library.list.auto!
    let old = 2
    library.list.auto = (request) =>
      old-- > 0 ? library.reply('expired' as const) : answer(request)
    await show({ reader, projects: ['PILOT'] })
    expect(library.list.count).toBe(3)
    expect(screen.queryByText(copy.stateFailed)).toBeNull()
    library.list.auto = () => library.reply('expired' as const)
    const { count } = library.list
    const other = await show({ projects: ['Second'], reader })
    expect(screen.getAllByText(copy.stateFailed)[0]).toBeVisible()
    expect(library.list.count - count).toBeLessThanOrEqual(2 * 3 * 2)
    other.unmount()
  })

  it('have no “retry” when a newer application created the library', async () => {
    const reader = new FakeReader()
    reader.library.fail('newer')
    await show({ reader, projects: ['PILOT'] })
    expect(screen.getByText(copy.stateFailed)).toBeVisible()
    expect(screen.queryByRole('button', { name: copy.retry })).toBeNull()
  })
})
