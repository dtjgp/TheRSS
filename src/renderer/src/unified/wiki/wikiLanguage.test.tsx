// @vitest-environment jsdom

import { act, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createServices,
  ServicesContext,
  useObservable,
  useServices,
  type AppServices
} from '../app/services'
import { Dialog } from '../components/Dialog'
import { setLanguage, textOf } from '../copy/language'
import { roundTrip } from '../copy/roundTrip.testSupport'
import { useLanguage } from '../copy/useLanguage'
import { wikiCopy } from '../copy/wiki'
import { flush, refuse } from '../today/fakeReader.testSupport'
import { openWikiWrite } from './openWikiWrite'
import { useWikiEntries } from './useWikiEntries'
import {
  blockedPromotion,
  FakeWiki,
  inboxReceipt,
  PAPER_TARGET,
  promotionReceipt,
  REPOSITORY_TARGET,
  repositoryItem
} from './wiki.testSupport'

/** LA6 and LA8 for the knowledge base: every step changes its language while it is on screen. */

/** The dialog and the message as the frame of the application shows them. */
function Page() {
  useLanguage()
  const { shell } = useServices() as AppServices
  const { dialog, message } = useObservable(shell)
  return (
    <>
      <p role="status">{message && textOf(message.text)}</p>
      {dialog && (
        <Dialog key={dialog.id} label={textOf(dialog.label)} onClose={shell.closeDialog}>
          {dialog.render(shell.closeDialog)}
        </Dialog>
      )}
    </>
  )
}

let wiki: FakeWiki
let services: AppServices
const user = userEvent.setup()
const press = async (name: string) => {
  await user.click(screen.getByRole('button', { name }))
  await act(flush)
}
const open = async (
  ...[kind, target]: [Parameters<typeof openWikiWrite>[1], typeof PAPER_TARGET]
) => {
  act(() => openWikiWrite(services, kind, target))
  await act(flush)
}
beforeEach(() => {
  setLanguage('zh')
  wiki = new FakeWiki()
  services = createServices(wiki.api())
})
afterEach(() => setLanguage('zh'))
const show = (more: React.ReactNode = null) =>
  render(
    <ServicesContext value={services}>
      <Page />
      {more}
    </ServicesContext>
  )

describe('the dialog of a write to the knowledge base', () => {
  it('changes at every step, and the message after it', async () => {
    show()
    await open('promotion', PAPER_TARGET)
    roundTrip(() =>
      expect(screen.getByRole('dialog', { name: 'Add to knowledge base' })).toBeVisible()
    )
    await press(wikiCopy.prepare)
    roundTrip(() => {
      expect(screen.getByText('What will be written to the knowledge base')).toBeVisible()
      expect(screen.getByText('3 pages, 2.6 MB')).toBeVisible()
      expect(screen.getByText('Fits the structured level.')).toBeVisible()
    })
    await press(wikiCopy.cancel)
    const text = 'Canceled. Nothing was written to the knowledge base.'
    roundTrip(() => expect(screen.getByText(text)).toBeVisible())
  })

  it('changes a result, an unknown result and a reason that is known or not', async () => {
    show()
    await open('promotion', PAPER_TARGET)
    await press(wikiCopy.prepare)
    wiki.confirm.auto = refuse
    await press(wikiCopy.confirm.promotion)
    roundTrip(() => expect(screen.getByText(/^There was no reply, /u)).toBeVisible())
    await press(wikiCopy.close)

    wiki.latest.auto = () => promotionReceipt({ status: 'partial', blockers: ['Unknown reason.'] })
    await open('promotion', PAPER_TARGET)
    roundTrip(() => {
      expect(screen.getByRole('heading', { name: 'Only partly written' })).toBeVisible()
      // A sentence that is not known is shown as it was written.
      expect(screen.getByText('Unknown reason.')).toBeVisible()
    })
    wiki.preview.auto = () => blockedPromotion('The folder is not ready.')
    await press(wikiCopy.prepareNew)
    roundTrip(() => expect(screen.getByRole('heading', { name: 'Can’t write now' })).toBeVisible())
  })

  it('names a capture and the kind of the item', async () => {
    show()
    await open('inbox', REPOSITORY_TARGET)
    roundTrip(() => {
      expect(screen.getByRole('dialog', { name: 'Capture to Inbox' })).toBeVisible()
      expect(screen.getByText('Repository')).toBeVisible()
    })
  })

  // R1-01: a capture never says that a note was added, and each button starts its own write.
  it.each([
    [
      'promotion',
      PAPER_TARGET,
      ['Add to knowledge base…', 'Added to the knowledge base'],
      ['Capture to Inbox…', 'Captured to Inbox'],
      [1, 0]
    ],
    [
      'inbox',
      REPOSITORY_TARGET,
      ['Capture to Inbox…', 'Captured to Inbox'],
      ['Add to knowledge base…', 'Added to the knowledge base'],
      [0, 1]
    ]
  ] as const)('confirms and reports a %s by its own name', async (kind, target, own, no, calls) => {
    const expectNo = (texts: readonly string[]) => {
      for (const text of texts) expect(screen.queryByText(text)).toBeNull()
    }
    const [button, receipt] = own
    show()
    await open(kind, target)
    if (kind === 'promotion') await press(wikiCopy.prepare)
    roundTrip(() => {
      expect(screen.getByRole('button', { name: button })).toBeVisible()
      expectNo(no)
    })
    await press(wikiCopy.confirm[kind])
    expect(screen.getByRole('heading', { name: '已写入知识库' })).toBeVisible()
    roundTrip(() => {
      expect(screen.getByRole('heading', { name: receipt })).toBeVisible()
      expectNo(no)
    })
    expect([wiki.confirm.count, wiki.confirmCapture.count]).toEqual(calls)
    await press(wikiCopy.close)

    // The last result has the same name when the dialog is opened again.
    wiki.latest.auto = () => promotionReceipt()
    wiki.latestCapture.auto = () => inboxReceipt()
    await open(kind, target)
    roundTrip(() => {
      expect(screen.getByRole('heading', { name: receipt })).toBeVisible()
      expectNo(no)
    })
  })
})

it('says in the new language that Obsidian and the share menu did not open', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mac')
  services = createServices(wiki.api({ shareLink: async () => ({ shown: false }) }))
  function Entries() {
    useLanguage()
    const entries = useWikiEntries({ kind: 'item', item: repositoryItem, sessionId: 'session-1' })
    return entries.map(({ id, label, onSelect }) => (
      <button key={id} type="button" onClick={onSelect}>
        {label}
      </button>
    ))
  }
  show(<Entries />)
  await act(flush)
  await press(wikiCopy.share)
  roundTrip(() => expect(screen.getByText('The share menu did not open. Try again.')).toBeVisible())
})
