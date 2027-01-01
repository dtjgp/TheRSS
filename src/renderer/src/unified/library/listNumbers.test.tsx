// @vitest-environment jsdom

import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { ChangeResult, LibraryChange, Reply, WorkKey } from '../../../../shared/library'
import { itemKey } from '../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { emptyCopy, TYPE_NAMES, workListCopy } from '../copy/library'
import { listCopy, messageCopy } from '../copy/common'
import { flush, refuse } from '../today/fakeReader.testSupport'
import {
  button,
  choose,
  end,
  fill,
  inPane,
  inRow,
  keyOf,
  newReader,
  put,
  reader,
  region,
  rows,
  settle,
  show,
  title
} from './libraryPage.testSupport'
import { WorkList, type WorkListSummary } from './WorkList'

beforeEach(newReader)

const more = async () => {
  fireEvent.click(button(workListCopy.more(50)))
  await settle()
}
/** The library stores every write at once, but its receipts wait for `release`. */
function holdReceipts() {
  const { change } = reader.library
  const answer = change.auto!
  const waiting: (() => void)[] = []
  change.auto = (sent: LibraryChange) => {
    const reply = answer(sent) as Reply<ChangeResult>
    return new Promise((resolve) => waiting.push(() => resolve(reply)))
  }
  return async () => {
    change.auto = answer
    await act(async () => {
      for (const release of waiting.splice(0)) release()
      await flush()
    })
    await settle()
  }
}
const REPOSITORY = itemKey('github:owner/name')

/** One list alone, with everything that its header was told. */
async function summaries(view: 'saved' | { readonly projectId: string }) {
  const seen: WorkListSummary[] = []
  const { services } = renderWithServices(
    <WorkList
      view={view}
      label={workListCopy.list}
      titleRef={{ current: null }}
      empty={emptyCopy.saved}
      header={(summary) => {
        seen.push(summary)
        return null
      }}
    />,
    fakeApi(reader)
  )
  await act(async () => {
    services.library.start()
    await flush()
  })
  const work = (key: WorkKey) => ({ key, origin: { kind: 'work' }, label: '' }) as const
  return { services, seen, work }
}
const UNKNOWN = { total: null, kind: 'unknown' }

describe('the numbers while a write is on its way', () => {
  it('are left out when a page was read meanwhile, and are right after the receipt', async () => {
    fill(150, { saved: true })
    await show('saved')
    const release = holdReceipts()
    fireEvent.click(inRow(1, listCopy.unsave))
    await settle()
    // Nothing was read since, so this number is exact.
    expect(end()).toContain(workListCopy.shown(49, 149))
    await more()
    expect(rows()).toHaveLength(99)
    expect(end()).toBe(workListCopy.more(50))
    await release()
    expect(end()).toContain(workListCopy.shown(100, 149))
  })

  it('are left out when the list was read between a removal and the next mark', async () => {
    fill(150, { saved: true })
    await show('saved')
    fireEvent.click(title(1))
    await settle()
    const { library } = reader
    const { auto } = library.change
    library.change.auto = null
    fireEvent.click(inPane(listCopy.unsave))
    const removal = library.change.last
    const receipt = library.commit(removal.args)
    fireEvent.click(inPane(listCopy.save))
    fireEvent.click(title(2))
    for (const type of [TYPE_NAMES.paper, TYPE_NAMES.all]) {
      fireEvent.click(button(type))
      await settle()
      expect(end()).toBe(workListCopy.more(50))
    }
    library.change.auto = auto
    await act(async () => {
      removal.reply(receipt)
      await flush()
    })
    await settle()
    expect(end()).toContain(workListCopy.shown(50, 150))
  })

  it('stay away when the list cannot be read after the receipt, until “retry”', async () => {
    fill(150, { saved: true })
    await show('saved')
    const release = holdReceipts()
    fireEvent.click(inRow(1, listCopy.unsave))
    await settle()
    await more()
    const answer = reader.library.list.auto
    reader.library.list.auto = refuse
    await release()
    expect(rows()).toHaveLength(99)
    expect(end()).toBe(workListCopy.more(50))
    expect(region()).toHaveTextContent(workListCopy.stale)
    reader.library.list.auto = answer
    fireEvent.click(button(workListCopy.retry))
    await settle()
    expect(end()).toContain(workListCopy.shown(100, 149))
  })

  it('are right again when the write failed after a page was read', async () => {
    fill(150, { saved: true })
    await show('saved')
    reader.library.change.auto = null
    fireEvent.click(inRow(1, listCopy.unsave))
    await more()
    expect(end()).toBe(workListCopy.more(50))
    await act(async () => {
      reader.library.change.last.reply(
        reader.library.reply({ result: 'failed', problem: 'storage' } as const)
      )
      await flush()
    })
    await settle()
    expect(rows()).toHaveLength(100)
    expect(end()).toContain(workListCopy.shown(100, 150))
  })

  it('come back at once with an undo, when nothing was read since', async () => {
    fill(60, { saved: true })
    await show('saved')
    fireEvent.click(inRow(1, listCopy.unsave))
    await settle()
    expect(end()).toContain(workListCopy.shown(49, 59))
    // The list is read again after an undo; this reading does not end.
    reader.library.list.auto = null
    fireEvent.click(screen.getByRole('button', { name: messageCopy.undo }))
    await settle()
    expect(end()).toContain(workListCopy.shown(50, 60))
  })

  it('wait for the new reading when an undo brings a work back that is not loaded', async () => {
    fill(60, { saved: true })
    const { user } = await show('saved')
    fireEvent.click(inRow(1, listCopy.unsave))
    await settle()
    // Another tab and back: the list was read without the work.
    await choose(user, 'queued')
    await choose(user, 'saved')
    expect(end()).toContain(workListCopy.shown(50, 59))
    const answer = reader.library.list.auto
    reader.library.list.auto = null
    fireEvent.click(screen.getByRole('button', { name: messageCopy.undo }))
    await settle()
    expect(end()).toBe(workListCopy.more(50))
    const { args, reply } = reader.library.list.last
    reader.library.list.auto = answer
    await act(async () => {
      reply((await answer!(args)) as never)
      await flush()
    })
    expect(end()).toContain(workListCopy.shown(50, 60))
  })

  it('count a late receipt of the tab before', async () => {
    fill(60, { saved: true, queued: true })
    const { user } = await show('saved')
    const release = holdReceipts()
    // The work leaves both lists. The next list is read when this is stored but not confirmed.
    fireEvent.click(inRow(60 - 10, '不感兴趣'))
    await choose(user, 'queued')
    expect(end()).not.toContain('/ 60')
    await release()
    expect(end()).toContain(workListCopy.shown(50, 59))
  })
})

describe('what the header is told', () => {
  it('is nothing while the last work that is no paper is perhaps still counted', async () => {
    const project = reader.library.putProject('A')
    const member = { projectIds: [project.id] }
    reader.library.put(REPOSITORY, { ...member, entry: { itemKind: 'repository' } })
    for (let index = 1; index <= 149; index += 1) reader.library.put(keyOf(index), member)
    const { services, seen, work } = await summaries({ projectId: project.id })
    expect(seen.at(-1)).toEqual({ total: 150, kind: 'mixed' })
    const release = holdReceipts()
    await act(async () => {
      services.library.setMember(work(REPOSITORY), project, false)
      await flush()
    })
    expect(seen.at(-1)).toEqual({ total: 149, kind: 'papers' })
    await more()
    expect(seen.at(-1)).toEqual(UNKNOWN)
    await release()
    expect(seen.at(-1)).toEqual({ total: 149, kind: 'papers' })
    await act(async () => {
      await services.undo.run()
      await flush()
    })
    expect(seen.at(-1)).toEqual({ total: 150, kind: 'mixed' })
  })

  it('is nothing after somebody else has changed the library, until it was read again', async () => {
    const project = reader.library.putProject('A')
    const member = { projectIds: [project.id] }
    for (let index = 1; index <= 53; index += 1) reader.library.put(keyOf(index), member)
    const { services, seen } = await summaries({ projectId: project.id })
    expect(seen.at(-1)).toEqual({ total: 53, kind: 'papers' })
    reader.library.changeOutside(() => {
      for (let index = 51; index <= 53; index += 1)
        reader.library.put(keyOf(index), { projectIds: [] })
      reader.library.put(REPOSITORY, { ...member, entry: { itemKind: 'repository' } })
    })
    const answer = reader.library.list.auto
    reader.library.list.auto = null
    await act(async () => {
      services.library.focused()
      await flush()
    })
    expect(seen.at(-1)).toEqual(UNKNOWN)
    reader.library.list.auto = refuse
    await act(async () => {
      reader.library.list.last.fail()
      await flush()
    })
    expect(rows()).toHaveLength(50)
    expect(seen.at(-1)).toEqual(UNKNOWN)
    reader.library.list.auto = answer
    fireEvent.click(button(workListCopy.retry))
    await settle()
    expect(seen.at(-1)).toEqual({ total: 51, kind: 'mixed' })
  })
})

describe('a list that could not be read again', () => {
  it('does not say that nothing is there', async () => {
    const { command } = await show()
    expect(region()).toHaveTextContent(emptyCopy.queued.heading)
    act(() => command('show-today'))
    await settle()
    put(1)
    const answer = reader.library.list.auto
    reader.library.list.auto = refuse
    act(() => command('show-saved'))
    await settle()
    expect(region()).toHaveTextContent(workListCopy.stale)
    expect(region()).not.toHaveTextContent(emptyCopy.queued.heading)
    expect(region()).not.toHaveTextContent(emptyCopy.queued.text)
    reader.library.list.auto = answer
    fireEvent.click(button(workListCopy.retry))
    await settle()
    expect(title(1)).toBeVisible()
    expect(end()).toBe(workListCopy.all(1))
  })

  it('says so above the part that scrolls, without taking the focus', async () => {
    fill(60)
    const { command } = await show()
    act(() => title(5).focus())
    reader.library.list.auto = refuse
    reader.library.changeOutside()
    fireEvent.focus(window)
    await settle()
    const panel = screen.getByRole('tabpanel')
    expect(region()).toHaveTextContent(workListCopy.stale)
    expect(within(panel).queryByText(workListCopy.stale)).toBeNull()
    expect(within(panel).queryByRole('button', { name: workListCopy.retry })).toBeNull()
    expect(title(5)).toHaveFocus()
    expect(end()).toBe(workListCopy.more(50))
    act(() => command('show-today'))
  })

  it('has its other notice there, too', async () => {
    fill(2)
    reader.library.projects.auto = refuse
    await show()
    expect(region()).toHaveTextContent(listCopy.stateFailed)
    expect(within(screen.getByRole('tabpanel')).queryByText(listCopy.stateFailed)).toBeNull()
  })
})
