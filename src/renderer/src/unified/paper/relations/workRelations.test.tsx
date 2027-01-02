// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkKey } from '../../../../../shared/library'
import { arxivKey, itemKey } from '../../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../../app/services.testSupport'
import { useObservable, useServices } from '../../app/services'
import { SurfaceContext } from '../../app/surface'
import { detailCopy } from '../../copy/detail'
import { FakeReader, flush, refuse } from '../../today/fakeReader.testSupport'
import { edition, FIRST, note, paper, report, SECOND } from '../../today/today.testSupport'
import { reportSubject } from '../subject'
import { RelationsTab } from './RelationsTab'

const copy = detailCopy.relations
const KEY = arxivKey('2512.00001')
const titled = (text: string) => ({ title: { text, from: 'item' } }) as const

let reader: FakeReader
beforeEach(() => {
  reader = new FakeReader()
})

async function show(key: WorkKey = KEY) {
  const subject = { kind: 'work', key, entry: null } as const
  const view = renderWithServices(<RelationsTab subject={subject} />, fakeApi(reader))
  await act(async () => {
    view.services.library.start()
    view.services.library.request([key])
    await flush()
    await flush()
  })
  return { ...view, user: userEvent.setup() }
}
const list = () => screen.getByRole('list', { name: copy.list })
const rows = () => within(list()).getAllByRole('listitem')
const row = (name: string) => rows().find((entry) => entry.textContent.includes(name))!
const describedAs = () => rows().map((entry) => entry.querySelector('small')!.textContent)
const opened = (services: { shell: { getSnapshot: () => { record: unknown } } }) =>
  (services.shell.getSnapshot().record as { target: unknown } | null)?.target

describe('a work that no report shows', () => {
  it('has its projects, the other works of them and its daily reports', async () => {
    const { library } = reader
    const project = library.putProject('PILOT')
    const projectIds = [project.id]
    library.put(KEY, { projectIds, editions: ['2026-12-20', '2026-12-17'] })
    library.put(arxivKey(SECOND), { projectIds, entry: titled('Peer') })
    library.put(arxivKey('2512.00003'), {
      projectIds,
      entry: titled('Ignored peer'),
      marks: { dismissed: true }
    })
    library.put(itemKey('github:one/two'), {
      projectIds,
      entry: { ...titled('one/two'), itemKind: 'repository' }
    })
    library.put(arxivKey('2512.00004'), { entry: titled('Not related') })
    const { user, services } = await show()
    expect(describedAs()).toEqual([
      '项目 · 已加入这个项目',
      '论文 · 同属项目 PILOT',
      '内容 · 同属项目 PILOT',
      '论文 · 同属项目 PILOT，已忽略',
      '日报 · 在这一期入选',
      '日报 · 在这一期入选'
    ])
    expect(list()).not.toHaveTextContent('Not related')
    const press = (name: string) => user.click(screen.getByRole('button', { name }))
    await press(copy.openPaper('Ignored peer'))
    expect(opened(services)).toEqual({ kind: 'work', key: arxivKey('2512.00003') })
    const daily = vi.spyOn(services.today, 'openEdition').mockReturnValue()
    await press(copy.openDaily('12月17日'))
    expect(daily).toHaveBeenCalledWith('2026-12-17', '2512.00001')
    await press(copy.openProject('PILOT'))
    expect(services.shell.getSnapshot()).toMatchObject({ page: 'project', projectId: project.id })
  })

  it.each([
    [15, false],
    [16, true],
    [17, true]
  ])('lists at most 16 works; with %s of them it says so: %s', async (count, isCut) => {
    const { library } = reader
    const projectIds = [library.putProject('PILOT').id]
    library.put(KEY, { projectIds })
    for (let index = 0; index < count; index++)
      library.put(itemKey(`folo:1:${index}`), {
        projectIds,
        entry: { ...titled(`Peer ${index}`), itemKind: 'article' },
        // Dismissed ones count too.
        marks: { dismissed: index % 2 === 1 }
      })
    await show()
    expect(rows()).toHaveLength(Math.min(count, 16) + 1)
    expect(screen.queryByText('最多列出 16 项。') !== null).toBe(isCut)
  })

  it('names a work of two projects once', async () => {
    const { library } = reader
    const projectIds = ['One', 'Two'].map((name) => library.putProject(name).id)
    library.put(KEY, { projectIds })
    library.put(arxivKey(SECOND), { projectIds, entry: titled('Peer') })
    await show()
    expect(rows()).toHaveLength(3)
    expect(row('Peer')).toHaveTextContent(copy.detail.sameProject('One'))
  })

  it('says that there is nothing only when everything was read', async () => {
    reader.library.work.auto = null
    await show()
    expect(screen.getByText(copy.loadingState)).toBeVisible()
    expect(screen.queryByText(copy.empty.heading)).toBeNull()
    await act(async () => {
      reader.library.work.last.reply(reader.library.recordReply(KEY))
      await flush()
    })
    expect(screen.getByRole('heading', { name: copy.empty.heading })).toBeVisible()
  })

  it('says what could not be read, and reads it again', async () => {
    const { library } = reader
    const projectIds = [library.putProject('PILOT').id]
    library.put(KEY, { projectIds })
    library.put(arxivKey(SECOND), { projectIds, entry: titled('Peer') })
    const answer = library.list.auto
    library.list.auto = refuse
    const { user } = await show()
    // What is known stays.
    expect(rows()).toHaveLength(1)
    expect(screen.getByText(copy.stateFailed)).toBeVisible()
    library.list.auto = answer
    await user.click(screen.getByRole('button', { name: copy.retry }))
    await act(flush)
    expect(screen.queryByText(copy.stateFailed)).toBeNull()
    expect(rows()).toHaveLength(2)
  })
})

describe('R10: the state of the other works while the page stays open', () => {
  const PEER = arxivKey(SECOND)
  const LAST = arxivKey('2512.00003')
  const peers = () => rows().flatMap(({ textContent }) => /Peer|Last/u.exec(textContent)?.[0] ?? [])
  const work = (key: WorkKey) => ({ key, origin: { kind: 'work' }, label: key }) as const
  const prepare = () => {
    const { library } = reader
    const project = library.putProject('PILOT')
    const projectIds = [project.id]
    library.put(KEY, { projectIds })
    library.put(PEER, { projectIds, entry: titled('Peer') })
    library.put(LAST, { projectIds, entry: titled('Last') })
    return project
  }
  const settle = (step: () => void) =>
    act(async () => {
      step()
      await flush()
      await flush()
    })

  it('marks a dismissed one and moves it to the end, and back again', async () => {
    prepare()
    const { services } = await show()
    expect(peers()).toEqual(['Peer', 'Last'])
    await settle(() => services.library.setMark(work(PEER), 'dismissed', true, 'user'))
    expect(peers()).toEqual(['Last', 'Peer'])
    expect(row('Peer')).toHaveTextContent('同属项目 PILOT，已忽略')
    await settle(() => services.library.setMark(work(PEER), 'dismissed', false, 'user'))
    expect(peers()).toEqual(['Peer', 'Last'])
  })

  it('leaves out one that was taken out of the project, and has one that was put in', async () => {
    const project = prepare()
    reader.library.put(arxivKey('2512.00004'), { entry: titled('Peer 4') })
    const { services } = await show()
    await settle(() => services.library.setMember(work(PEER), project, false))
    expect(peers()).toEqual(['Last'])
    await settle(() => services.library.request([arxivKey('2512.00004')]))
    await settle(() => services.library.setMember(work(arxivKey('2512.00004')), project, true))
    expect(row('Peer 4')).toHaveTextContent('同属项目 PILOT')
  })

  it('has the present name of the project', async () => {
    const project = prepare()
    const { services } = await show()
    await settle(
      () =>
        void services.library.change({
          ...{ kind: 'rename-project', projectId: project.id },
          name: 'Renamed'
        })
    )
    expect(row('Peer')).toHaveTextContent('同属项目 Renamed')
    expect(list()).not.toHaveTextContent('PILOT')
  })

  it('is read again when the user comes back to the page', async () => {
    prepare()
    const subject = { kind: 'work', key: KEY, entry: null } as const
    const page = (active: boolean) => (
      <SurfaceContext value={{ id: 'library', active }}>
        <RelationsTab subject={subject} />
      </SurfaceContext>
    )
    const { rerender } = await show()
    rerender(page(true))
    await act(flush)
    rerender(page(false))
    await act(flush)
    const { count } = reader.library.list
    rerender(page(true))
    await act(flush)
    expect(reader.library.list.count).toBeGreaterThan(count)
  })

  it('says when not all dismissed works were read', async () => {
    prepare()
    const { library } = reader
    const answer = library.list.auto!
    library.list.auto = async (request) => {
      const reply = await answer({ ...request, cursor: null })
      const page = reply.value
      if (request.view !== 'dismissed' || page === null || page === 'expired') return reply
      return { ...reply, value: { ...page, next: '0 more' } }
    }
    await show()
    expect(library.list.calls.filter(({ args }) => args.view === 'dismissed')).toHaveLength(20)
    expect(screen.getByText('已忽略的内容没有读完，可能还有同项目的内容。')).toBeVisible()
  })
})

function Today() {
  const { today } = useServices()
  const snapshot = useObservable(today)
  if (snapshot.view.phase !== 'edition' || snapshot.paper.phase === 'closed') return null
  const subject = reportSubject(snapshot, snapshot.paper.paper)
  return subject && <RelationsTab subject={subject} />
}

describe('a report paper', () => {
  const RELATED = '2512.00009'
  async function open() {
    const papers = [paper(FIRST, { related: [RELATED, '2512.00010'] }), paper(SECOND)]
    reader.report.auto = ({ arxivId }) =>
      report(
        edition({
          papers,
          ...(arxivId ? { note: note(arxivId, { projects: ['Only in the note'] }) } : {})
        })
      )
    const view = renderWithServices(<Today />, fakeApi(reader))
    await act(async () => {
      view.services.library.start()
      view.services.library.request([arxivKey(FIRST), arxivKey(SECOND)])
      view.services.today.start()
      await flush()
      view.services.today.openPaper(FIRST)
      await flush()
      await flush()
    })
    return { ...view, user: userEvent.setup() }
  }

  it('opens a related paper from its local record, else its original', async () => {
    reader.library.put(arxivKey(RELATED), {
      entry: titled('A stored paper'),
      marks: { dismissed: true }
    })
    const { user, services } = await open()
    expect(row('A stored paper')).toHaveTextContent('记录中写有这篇论文的编号，已忽略')
    expect(row('2512.00010')).toHaveTextContent(copy.openSource('arXiv 2512.00010'))
    await user.click(screen.getByRole('button', { name: copy.openPaper('A stored paper') }))
    expect(opened(services)).toEqual({ kind: 'work', key: arxivKey(RELATED) })
  })

  const original = () => screen.queryByRole('button', { name: copy.openSource(`arXiv ${RELATED}`) })
  const anyway = () => screen.queryByRole('button', { name: `打开原文 arXiv ${RELATED}` })
  const answerWorks = (how: 'fail' | 'reply') =>
    act(async () => {
      const { work } = reader.library
      for (const call of work.calls)
        if (how === 'fail') call.fail()
        else call.reply(reader.library.recordReply(call.args))
      await flush()
    })

  it('waits until it is known that a paper has no local record', async () => {
    reader.library.work.auto = null
    await open()
    expect(original()).toBeDisabled()
    await answerWorks('reply')
    expect(original()).toBeEnabled()
    expect(screen.queryByText(copy.localFailed)).toBeNull()
  })

  it('R11: does not take a failed read for no record, and tries again', async () => {
    reader.library.put(arxivKey(RELATED), { entry: titled('A stored paper') })
    const answer = reader.library.work.auto
    reader.library.work.auto = refuse
    const { user, services } = await open()
    expect(screen.getByText(copy.localFailed)).toBeVisible()
    expect(original()).toBeNull()
    // The user can still choose the original.
    const window = vi.spyOn(globalThis, 'open').mockReturnValue(null)
    await user.click(anyway()!)
    expect(window.mock.calls[0]![0]).toBe(`https://arxiv.org/abs/${RELATED}`)
    window.mockRestore()

    reader.library.work.auto = answer
    await user.click(screen.getByRole('button', { name: copy.retry }))
    await act(flush)
    expect(screen.queryByText(copy.localFailed)).toBeNull()
    expect(anyway()).toBeNull()
    await user.click(screen.getByRole('button', { name: copy.openPaper('A stored paper') }))
    expect(opened(services)).toEqual({ kind: 'work', key: arxivKey(RELATED) })
  })

  it('R11: a library of a newer application has no retry', async () => {
    reader.library.fail('newer')
    await open()
    expect(anyway()).toBeEnabled()
    expect(screen.queryByRole('button', { name: copy.retry })).toBeNull()
  })

  it('names dismissed papers after the others of the same kind', async () => {
    const { library } = reader
    library.put(arxivKey(RELATED), { entry: titled('Ignored'), marks: { dismissed: true } })
    library.put(arxivKey('2512.00010'), { entry: titled('Active') })
    await open()
    const papers = rows().flatMap(
      ({ textContent }) => /Ignored|Active/u.exec(textContent)?.[0] ?? []
    )
    expect(papers).toEqual(['Active', 'Ignored'])
  })

  it('opens an own project; one that is only in the note has no button', async () => {
    const project = reader.library.putProject('PILOT')
    reader.library.putProject('Only in the note')
    reader.library.put(arxivKey(FIRST), { projectIds: [project.id] })
    reader.library.put(arxivKey(SECOND), {
      projectIds: [project.id],
      marks: { dismissed: true }
    })
    const { user, services } = await open()
    expect(row('Only in the note')).toHaveTextContent('项目 · 笔记中写有这个项目')
    expect(within(row('Only in the note')).getAllByRole('button')).toHaveLength(1)
    expect(row(`Paper ${SECOND}`)).toHaveTextContent('同属项目 PILOT，已忽略')
    await user.click(screen.getByRole('button', { name: copy.openProject('PILOT') }))
    expect(services.shell.getSnapshot()).toMatchObject({ page: 'project', projectId: project.id })
  })
})
