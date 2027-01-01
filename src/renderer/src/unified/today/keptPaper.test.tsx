// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import { userEvent, type UserEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReaderReportRequest } from '../../../../shared/readerWorkspace'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { detailCopy } from '../copy/detail'
import { wikiCopy } from '../copy/wiki'
import { listCopy, readerCopy } from '../copy/common'
import { WeeklyPage } from '../weekly/WeeklyPage'
import { FakeReader, flush, refuse } from './fakeReader.testSupport'
import {
  config,
  edition,
  FIRST,
  note,
  OTHER_SCOPE,
  paper,
  report,
  SECOND,
  settings
} from './today.testSupport'
import { TodayPage } from './TodayPage'

/**
 * The switch for Obsidian changes no report, but its save makes the ticket of the open edition void.
 * When that cannot be renewed, the user goes on with the paper, and nothing is written from it.
 */

const TEXT = 'Synthetic reason'
let reader: FakeReader
let stored = settings({ obsidian: true })
const answer = ({ kind, arxivId }: ReaderReportRequest) =>
  report(edition({ kind, ...(arxivId ? { note: note(arxivId) } : {}) }), {
    obsidianEnabled: stored.obsidian
  })
beforeEach(() => {
  // jsdom has no layout.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  reader = new FakeReader()
  stored = settings({ obsidian: true })
  reader.config.auto = () => config({ settings: stored })
  reader.save.auto = (next) => {
    stored = next
    return refuse()
  }
  reader.report.auto = answer
})

const settled = () => act(flush)
const pane = () => screen.queryByRole('region', { name: readerCopy.paperRegion })
const inPane = () => within(pane()!)
const list = () => within(screen.getByRole('region', { name: listCopy.region }))
type Page = 'today' | 'weekly'

async function openPaper(page: Page) {
  Element.prototype.scrollIntoView = vi.fn()
  const { services } = renderWithServices(
    page === 'today' ? <TodayPage /> : <WeeklyPage active />,
    fakeApi(reader)
  )
  act(services[page].start)
  act(services.library.start)
  await settled()
  const user = userEvent.setup()
  await user.click(list().getByRole('button', { name: new RegExp(`^Paper ${FIRST}`, 'u') }))
  await settled()
  expect(pane()).toHaveTextContent(TEXT)
  /** Obsidian is switched off. That is stored, and the reply is lost. */
  const switchOff = () =>
    act(async () => {
      await services.readerSettings.save('obsidian', { obsidian: false })
      await flush()
    })
  return { user, switchOff, services }
}
const openMenu = (user: UserEvent) =>
  user.click(inPane().getByRole('button', { name: readerCopy.more }))

describe.each(['today', 'weekly'] as const)('the open paper of the page %s', (page) => {
  it('stays when its edition cannot be read again, and says so', async () => {
    const { user, switchOff } = await openPaper(page)
    reader.report.auto = refuse
    await switchOff()
    expect(pane()).toHaveTextContent(TEXT)
    expect(pane()).toHaveTextContent(readerCopy.outdated)
    // The switch follows the settings, and no answer of a report is needed for it.
    await openMenu(user)
    const entry = screen.getByRole('menuitem', { name: new RegExp(wikiCopy.openInObsidian, 'u') })
    expect(entry).toBeDisabled()
    expect(entry).toHaveTextContent(wikiCopy.obsidianOff)
    await user.keyboard('{Escape}')

    // Nothing is written with the void ticket.
    expect(inPane().getByRole('button', { name: listCopy.save })).toBeDisabled()
    await user.click(screen.getByRole('tab', { name: /^摘记/u }))
    const field = screen.getByRole('textbox', { name: detailCopy.notes.field })
    await user.type(field, 'draft')
    expect(screen.getByRole('button', { name: detailCopy.notes.save })).toBeDisabled()

    // A second failure keeps it too, and then everything is as before.
    const again = () => inPane().getByRole('button', { name: readerCopy.retry })
    await user.click(again())
    await settled()
    expect(field).toHaveValue('draft')
    reader.report.auto = answer
    await user.click(again())
    await settled()
    expect(pane()).not.toHaveTextContent(readerCopy.outdated)
    expect(screen.getByRole('textbox', { name: detailCopy.notes.field })).toHaveValue('draft')
    expect(screen.getByRole('button', { name: detailCopy.notes.save })).toBeEnabled()
    expect(inPane().getByRole('button', { name: listCopy.save })).toBeEnabled()
  })

  it.each([readerCopy.joinProject, readerCopy.more])(
    'closes the projects that were opened with “%s”, until it has a new ticket',
    async (menu) => {
      reader.library.putProject('Synthetic')
      const { user, switchOff } = await openPaper(page)
      reader.report.auto = null
      await switchOff()
      const open = async () => {
        await user.click(inPane().getByRole('button', { name: menu }))
        const entry = screen.queryByRole('menuitem', { name: readerCopy.joinProjectEntry })
        if (entry) await user.click(entry)
      }
      const project = () => screen.queryByRole('menuitemcheckbox', { name: 'Synthetic' })
      await open()
      expect(project()).toBeEnabled()
      const count = reader.library.change.count
      await act(async () => {
        reader.report.last.fail()
        await flush()
      })
      expect(pane()).toHaveTextContent(readerCopy.outdated)
      expect(project()).toBeNull()
      expect(inPane().getByRole('button', { name: readerCopy.joinProject })).toBeDisabled()

      const ticket = `2.${'d'.repeat(64)}`
      reader.report.auto = (request) => ({ ...answer(request), ticket })
      await user.click(inPane().getByRole('button', { name: readerCopy.retry }))
      await settled()
      expect(reader.library.change.count).toBe(count)
      await open()
      await user.click(project()!)
      await settled()
      expect(reader.library.changes().slice(count)).toMatchObject([
        { kind: 'member', key: arxivKey(FIRST), origin: { kind: 'report', ticket } }
      ])
    }
  )

  it('cannot be restored in the reader or beside its list while its ticket is void', async () => {
    const { switchOff, services } = await openPaper(page)
    act(() => {
      reader.library.put(arxivKey(FIRST), { marks: { dismissed: true } })
      services.library.request([arxivKey(FIRST)], true)
    })
    await settled()
    const buttons = () => screen.getAllByRole('button', { name: readerCopy.restore })
    expect(buttons()).toHaveLength(2)
    for (const button of buttons()) expect(button).toBeEnabled()
    reader.report.auto = refuse
    await switchOff()
    expect(buttons()).toHaveLength(2)
    for (const button of buttons()) expect(button).toBeDisabled()
  })

  it('follows the settings that were read last, also when their own value is the same', async () => {
    const { services } = await openPaper(page)
    const controller = services[page]
    const isOn = () => controller.getSnapshot().detail?.obsidianEnabled
    expect(isOn()).toBe(true)
    // Switched off outside this window. The paper is opened again, and its answer is the newest.
    stored = settings({ obsidian: false })
    await act(async () => {
      controller.closePaper()
      controller.openPaper(FIRST)
      await flush()
    })
    expect(isOn()).toBe(false)
    // Switched on again outside. The settings that this page knows have been “on” all the time.
    stored = settings({ obsidian: true })
    const { count } = reader.report
    await act(async () => {
      services.readerSettings.open()
      await flush()
    })
    expect(isOn()).toBe(true)
    expect(reader.report.count).toBe(count)
  })

  it('stays when only the paper itself cannot be read again', async () => {
    const { switchOff } = await openPaper(page)
    reader.report.auto = (request) => (request.arxivId ? refuse() : answer(request))
    await switchOff()
    expect(pane()).toHaveTextContent(TEXT)
    // The same edition was read, so its new ticket can be used.
    expect(inPane().getByRole('button', { name: listCopy.save })).toBeEnabled()
  })

  it('closes when the new edition does not have it', async () => {
    const { switchOff } = await openPaper(page)
    reader.report.auto = ({ kind }) => report(edition({ kind, papers: [paper(SECOND)] }))
    await switchOff()
    expect(pane()).toBeNull()
  })

  it('closes when the settings lead to another source', async () => {
    const { switchOff } = await openPaper(page)
    reader.config.auto = () => config({ settings: stored, sourceScope: OTHER_SCOPE })
    await switchOff()
    expect(pane()).toBeNull()
  })
})
