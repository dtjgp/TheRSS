// @vitest-environment jsdom

import { act, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createServices, ServicesContext, useObservable, type AppServices } from '../app/services'
import type { ItemTarget } from '../app/triage'
import { Dialog } from '../components/Dialog'
import { wikiCopy } from '../copy/wiki'
import { wikiStatusCopy } from '../copy/common'
import { textOf } from '../copy/language'
import { flush } from '../today/fakeReader.testSupport'
import { openWikiWrite } from './openWikiWrite'
import {
  blockedPromotion,
  FakeWiki,
  inboxPreview,
  inboxReceipt,
  PAPER_TARGET,
  promotionPreview,
  promotionReceipt,
  REPOSITORY_TARGET,
  skippedPromotion,
  wikiStatus
} from './wiki.testSupport'
import type { WikiWriteKind } from './wikiWrites'

/** The one dialog of the application, as its frame shows it. */
function OpenDialog({ services }: { readonly services: AppServices }) {
  const { dialog } = useObservable(services.shell)
  return (
    dialog && (
      <Dialog
        key={dialog.id}
        label={textOf(dialog.label)}
        canClose={() => !services.modal.getSnapshot().locked}
        onClose={services.shell.closeDialog}
      >
        {dialog.render(services.shell.closeDialog)}
      </Dialog>
    )
  )
}

describe('the dialog of a write to the wiki', () => {
  let wiki: FakeWiki
  let services: AppServices
  const user = userEvent.setup()
  const settle = () => act(flush)
  const open = async (kind: WikiWriteKind = 'promotion', target: ItemTarget = PAPER_TARGET) => {
    act(() => openWikiWrite(services, kind, target))
    await settle()
  }
  const button = (name: string) => screen.getByRole('button', { name })
  const press = async (name: string) => {
    await user.click(button(name))
    await settle()
  }
  const text = () => screen.getByRole('dialog').textContent
  /** The values of one line of facts. */
  const fact = (name: string) => {
    const line = within(screen.getByRole('dialog')).queryByText(name, { selector: 'dt' })
    return line?.parentElement?.querySelector('dd')?.textContent ?? null
  }

  beforeEach(() => {
    wiki = new FakeWiki()
    services = createServices(wiki.api())
    render(
      <ServicesContext value={services}>
        <OpenDialog services={services} />
      </ServicesContext>
    )
  })

  it('explains the cost, shows the facts of the preview and writes after the click', async () => {
    await open()
    expect(screen.getByRole('dialog', { name: wikiCopy.title.promotion })).toBeVisible()
    expect(screen.getByRole('heading', { level: 2 })).toHaveFocus()
    expect(text()).toContain(wikiCopy.cost)
    expect(text()).toContain('arXiv 2601.00001v2')
    wiki.preview.auto = null
    await press(wikiCopy.prepare)
    expect(screen.getByRole('status')).toHaveTextContent(wikiCopy.preparing)
    expect(screen.getByRole('status').contains(document.activeElement)).toBe(true)
    wiki.preview.last.reply(promotionPreview())
    await settle()

    expect(screen.getByRole('heading', { name: wikiCopy.previewHeading })).toHaveFocus()
    expect(fact(wikiCopy.destination)).toBe('知识库')
    expect(fact(wikiCopy.level)).toBe('L2')
    expect(fact(wikiCopy.rationale)).toBe('Fits the structured level.')
    expect(fact(wikiCopy.pdf)).toBe('3 页，2.6 MB')
    expect(fact(wikiCopy.evidence)).toBe(
      '笔记依据在本机核对过的全文 PDF。作者报告的结果没有经过复现。'
    )
    expect(fact(wikiCopy.expiresAt)).toMatch(/^\d+月\d+日 \d\d:\d\d$/u)
    expect(fact(wikiCopy.intendedPaths)).toBe(promotionPreview().intendedPaths.join(''))
    expect(fact(wikiCopy.source)).toBeNull()
    const technical = screen.getByText(wikiCopy.technical).closest('details')!
    expect(technical.open).toBe(false)
    expect(within(technical).getByText('a'.repeat(64))).toBeInTheDocument()
    expect(within(technical).getByText('d'.repeat(64))).toBeInTheDocument()

    await press(wikiCopy.confirm.promotion)
    expect(screen.getByRole('heading', { name: '已写入知识库' })).toHaveFocus()
    expect(fact(wikiCopy.createdPaths)).toBe(promotionReceipt().createdPaths.join(''))
    expect(fact(wikiCopy.updatedPaths)).toBe(promotionReceipt().updatedPaths.join(''))
    expect(fact(wikiCopy.audit)).toBe('Automation_Conversations/one.md')
    expect(fact(wikiCopy.why)).toBeNull()
    expect(screen.queryByRole('button', { name: wikiCopy.confirm.promotion })).toBeNull()
    await press(wikiCopy.close)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the source of a capture, but no level and no PDF', async () => {
    await open('inbox', REPOSITORY_TARGET)
    expect(screen.getByRole('dialog', { name: wikiCopy.title.inbox })).toBeVisible()
    expect(text()).not.toContain(wikiCopy.cost)
    expect(fact(wikiCopy.destination)).toBe('知识库的 Inbox')
    expect(fact(wikiCopy.source)).toBe('GitHub')
    expect(fact(wikiCopy.kind)).toBe('代码仓库')
    expect(fact(wikiCopy.address)).toBe('https://github.com/example/routing')
    expect(screen.queryByRole('link')).toBeNull()
    expect(fact(wikiCopy.evidence)).toBe('Another boundary of the service.')
    for (const name of [wikiCopy.level, wikiCopy.rationale, wikiCopy.pdf])
      expect(fact(name)).toBeNull()
    await press(wikiCopy.cancel)
    expect(wiki.cancelCapture.last.args).toBe(inboxPreview().previewId)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('stays open while the files are written', async () => {
    wiki.confirm.auto = null
    await open()
    await press(wikiCopy.prepare)
    await press(wikiCopy.confirm.promotion)
    expect(text()).toContain(wikiCopy.writing)
    for (const name of [wikiCopy.confirm.promotion, wikiCopy.cancel, wikiCopy.close])
      expect(screen.queryByRole('button', { name })).toBeNull()
    await user.keyboard('{Escape}')
    act(() => services.navigate.openPage('weekly'))
    act(() => openWikiWrite(services, 'inbox', REPOSITORY_TARGET))
    expect(screen.getByRole('dialog', { name: wikiCopy.title.promotion })).toBeVisible()
    expect(services.shell.getSnapshot().page).toBe('today')
    await settle()
    expect(wiki.latestCapture.count).toBe(0)
    wiki.confirm.last.reply(promotionReceipt())
    await settle()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lists why it cannot write and offers no confirmation', async () => {
    wiki.preview.auto = () => blockedPromotion('<img src=x> is not available')
    await open()
    await press(wikiCopy.prepare)
    expect(screen.getByRole('heading', { name: wikiCopy.blockedHeading })).toHaveFocus()
    expect(screen.getByText('<img src=x> is not available')).toBeVisible()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByRole('button', { name: wikiCopy.confirm.promotion })).toBeNull()
    await press(wikiCopy.close)
    expect(wiki.cancel.count).toBe(0)
  })

  it.each([
    ['partial', '写入没有全部完成'],
    ['blocked', '没有完成写入'],
    ['no-change', '没有完成写入'],
    ['no-source', '没有完成写入'],
    ['failed', '没有完成写入']
  ] as const)('does not show %s as a success', async (status, heading) => {
    wiki.confirm.auto = () =>
      promotionReceipt({
        status,
        evidenceTier: 'partial',
        createdPaths: ['raw/papers/one.pdf'],
        updatedPaths: [],
        blockers: ['A verifier failed.']
      })
    await open()
    await press(wikiCopy.prepare)
    await press(wikiCopy.confirm.promotion)
    expect(screen.getByRole('heading', { name: heading })).toHaveFocus()
    expect(text()).not.toContain('已写入知识库')
    expect(fact(wikiCopy.createdPaths)).toBe('raw/papers/one.pdf')
    expect(fact(wikiCopy.updatedPaths)).toBeNull()
    expect(fact(wikiCopy.why)).toBe('Summary of the service.A verifier failed.')
  })

  it('does not guess the files of a receipt without paths', async () => {
    wiki.confirm.auto = () =>
      promotionReceipt({
        status: 'partial',
        evidenceTier: 'partial',
        createdPaths: [],
        updatedPaths: [],
        auditPath: null
      })
    await open()
    await press(wikiCopy.prepare)
    await press(wikiCopy.confirm.promotion)
    expect(text()).toContain(wikiCopy.noPaths)
    expect(text()).not.toContain('raw/papers/one.pdf')
  })

  it('says only that nothing was written after the system question was refused', async () => {
    wiki.confirm.auto = skippedPromotion
    await open()
    await press(wikiCopy.prepare)
    await press(wikiCopy.confirm.promotion)
    expect(screen.getByRole('heading', { name: wikiCopy.canceled })).toHaveFocus()
    expect(fact(wikiCopy.why)).toBeNull()
    expect(text()).not.toContain('Summary of the service.')
  })

  it('does not claim a result without an answer, and only checks the wiki again', async () => {
    wiki.confirm.auto = () => Promise.reject(new Error('/Users/someone/private'))
    wiki.status.mockResolvedValue({
      checkedAt: '2026-12-27T10:00:00.000Z',
      statuses: { '2601.00001': wikiStatus({ status: 'not-found' }) }
    })
    await open()
    await press(wikiCopy.prepare)
    await press(wikiCopy.confirm.promotion)
    expect(screen.getByRole('heading', { name: wikiCopy.noAnswer })).toHaveFocus()
    expect(text()).not.toContain('/Users/someone')
    expect(fact(wikiCopy.previewPaths)).toBe(promotionPreview().intendedPaths.join(''))
    expect(fact(wikiCopy.status)).toContain('知识库中没有')
    wiki.status.mockRejectedValue(new Error('failed'))
    await press(wikiStatusCopy.recheck)
    expect(fact(wikiCopy.status)).toContain(wikiStatusCopy.unavailable)
    expect(wiki.status).toHaveBeenCalledTimes(2)
    expect(wiki.confirm.count).toBe(1)
  })

  it('has no status to check after a capture without an answer', async () => {
    wiki.confirmCapture.auto = () => Promise.reject(new Error('failed'))
    await open('inbox', REPOSITORY_TARGET)
    await press(wikiCopy.confirm.inbox)
    expect(text()).toContain(wikiCopy.noAnswer)
    expect(fact(wikiCopy.previewPaths)).toBe(inboxPreview().intendedPaths.join(''))
    expect(fact(wikiCopy.status)).toBeNull()
  })

  it('replaces an expired preview', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await open()
      await press(wikiCopy.prepare)
      vi.setSystemTime(Date.now() + 31 * 60_000)
      await press(wikiCopy.confirm.promotion)
      expect(text()).toContain(wikiCopy.expired)
      expect(text()).toContain(wikiCopy.cost)
      expect(button(wikiCopy.confirm.promotion)).toBeDisabled()
      expect(wiki.confirm.count).toBe(0)
      await press(wikiCopy.prepareAgain)
      expect(button(wikiCopy.confirm.promotion)).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('explains a failed preparation and prepares again', async () => {
    wiki.preview.auto = () => Promise.reject(new Error('/Users/someone/private'))
    await open()
    await press(wikiCopy.prepare)
    expect(screen.getByRole('heading', { name: wikiCopy.notPrepared })).toHaveFocus()
    expect(text()).toContain(wikiCopy.reasons.failed)
    expect(text()).not.toContain('/Users/someone')
    wiki.preview.auto = () => promotionPreview()
    await press(wikiCopy.retry)
    expect(button(wikiCopy.confirm.promotion)).toBeEnabled()
  })

  it('waits for the preparation that was closed', async () => {
    wiki.preview.auto = null
    await open()
    await press(wikiCopy.prepare)
    await press(wikiCopy.cancel)
    await open()
    expect(text()).toContain(wikiCopy.ending)
    expect(button(wikiCopy.prepare)).toBeDisabled()
    wiki.preview.last.fail()
    await settle()
    expect(text()).not.toContain(wikiCopy.ending)
    expect(button(wikiCopy.prepare)).toBeEnabled()
  })

  it('shows the last result before a new preview', async () => {
    wiki.latestCapture.auto = () => inboxReceipt()
    await open('inbox', REPOSITORY_TARGET)
    expect(screen.getByRole('heading', { name: wikiCopy.lastResult })).toBeVisible()
    expect(text()).toContain('已写入知识库')
    expect(text()).toContain('receipt-2')
    await press(wikiCopy.prepareNew)
    expect(text()).not.toContain(wikiCopy.lastResult)
    expect(button(wikiCopy.confirm.inbox)).toBeEnabled()
  })

  it('says that the last result cannot be read', async () => {
    wiki.latest.auto = () => Promise.reject(new Error('failed'))
    await open()
    expect(text()).toContain(wikiCopy.lastFailed)
    expect(button(wikiCopy.prepare)).toBeEnabled()
  })

  it.each(['promotion', 'inbox'] as const)(
    'does not call a %s that never got a final receipt a failure (R2)',
    async (kind) => {
      const isPromotion = kind === 'promotion'
      const latest = isPromotion ? wiki.latest : wiki.latestCapture
      const final = isPromotion ? promotionReceipt() : inboxReceipt()
      const running = { status: 'running', evidenceTier: 'pending', completedAt: null }
      latest.auto = () => ({ ...final, ...running }) as never
      await open(kind, isPromotion ? PAPER_TARGET : REPOSITORY_TARGET)
      expect(screen.getByRole('heading', { name: wikiCopy.noAnswer })).toBeVisible()
      expect(text()).not.toContain('没有完成写入')
      expect(text()).not.toContain(wikiCopy.noPaths)
      for (const name of [wikiCopy.previewPaths, wikiCopy.createdPaths, wikiCopy.intendedPaths])
        expect(fact(name)).toBeNull()
      expect(fact(wikiCopy.status) === null).toBe(!isPromotion)
      await press(wikiStatusCopy.recheck)
      expect(text()).toContain(wikiCopy.recheckUnchanged)
      latest.auto = () => final as never
      await press(wikiStatusCopy.recheck)
      expect(screen.getByRole('heading', { name: '已写入知识库' })).toBeVisible()
      expect(screen.queryByRole('heading', { name: wikiCopy.noAnswer })).toBeNull()
      expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
    }
  )

  it('checks a capture without an answer again (N2)', async () => {
    wiki.confirmCapture.auto = () => inboxReceipt({ sourceHash: 'c'.repeat(64) })
    await open('inbox', REPOSITORY_TARGET)
    await press(wikiCopy.confirm.inbox)
    expect(screen.getByRole('heading', { name: wikiCopy.noAnswer })).toHaveFocus()
    wiki.latestCapture.auto = () => inboxReceipt({ completedAt: '2099-01-01T00:00:00.000Z' })
    await press(wikiStatusCopy.recheck)
    expect(screen.getByRole('heading', { name: '已写入知识库' })).toHaveFocus()
  })

  it('names the paper of the preview, not the one of the list (R3)', async () => {
    const title = 'A different saved title'
    wiki.preview.auto = () => promotionPreview({ title })
    await open()
    await press(wikiCopy.prepare)
    expect(text()).toContain(title)
    expect(text()).not.toContain(PAPER_TARGET.title)
    await press(wikiCopy.confirm.promotion)
    expect(text()).toContain(title)
    expect(text()).not.toContain(PAPER_TARGET.title)
  })

  it('asks to open a changed paper again and offers no new preparation (R3)', async () => {
    wiki.preview.auto = () => promotionPreview({ arxivId: '2601.00002' })
    await open()
    await press(wikiCopy.prepare)
    expect(text()).toContain(wikiCopy.reasons.changed)
    expect(screen.queryByRole('button', { name: wikiCopy.retry })).toBeNull()
    expect(text()).not.toContain(wikiCopy.cost)
  })

  it('shows the cost beside every button that prepares a promotion (N1)', async () => {
    const isBeside = (name: string) =>
      button(name).closest('.tr-wiki-actions')!.textContent.includes(wikiCopy.cost)
    await open()
    expect(isBeside(wikiCopy.prepare)).toBe(true)
    wiki.preview.auto = () => Promise.reject(new Error('failed'))
    await press(wikiCopy.prepare)
    expect(isBeside(wikiCopy.retry)).toBe(true)
    wiki.preview.auto = () => promotionPreview({ expiresAt: '2026-01-01T00:00:00.000Z' })
    await press(wikiCopy.retry)
    await act(() => new Promise((done) => setTimeout(done, 5)))
    expect(isBeside(wikiCopy.prepareAgain)).toBe(true)
    await press(wikiCopy.cancel)
    wiki.latest.auto = () => promotionReceipt()
    await open()
    expect(isBeside(wikiCopy.prepareNew)).toBe(true)
  })

  it('shows no success beside a result that is unknown, also after a recheck (N7)', async () => {
    const old = promotionReceipt({ id: 'old', completedAt: '2099-01-01T00:00:00.000Z' })
    wiki.latest.auto = () => old
    await open()
    await press(wikiCopy.prepareNew)
    wiki.confirm.auto = () => Promise.reject(new Error('failed'))
    await press(wikiCopy.confirm.promotion)
    const expectUnknown = () => {
      expect(screen.getByRole('heading', { name: wikiCopy.noAnswer })).toBeVisible()
      expect(text()).not.toContain('已写入知识库')
    }
    expectUnknown()
    await press(wikiStatusCopy.recheck)
    expect(text()).toContain(wikiCopy.recheckUnchanged)
    expectUnknown()
  })

  describe('the reminder to check the wiki first (N8)', () => {
    const isBeside = (name: string) =>
      button(name).closest('.tr-wiki-actions')!.textContent.includes(wikiCopy.checkFirst)
    const running = { status: 'running', evidenceTier: 'pending', completedAt: null } as const

    it.each([
      ['has no final receipt', () => promotionReceipt(running)],
      ['cannot be read', () => Promise.reject(new Error('failed'))]
    ])('stays until the confirmation when the last result %s', async (_name, latest) => {
      wiki.latest.auto = latest
      wiki.preview.auto = () => Promise.reject(new Error('failed'))
      await open()
      const start = screen.queryByRole('button', { name: wikiCopy.prepareNew })
      const name = start ? wikiCopy.prepareNew : wikiCopy.prepare
      expect(isBeside(name)).toBe(true)
      await press(name)
      expect(isBeside(wikiCopy.retry)).toBe(true)
      wiki.preview.auto = null
      await press(wikiCopy.retry)
      expect(isBeside(wikiCopy.cancel)).toBe(true)
      wiki.preview.last.reply(promotionPreview())
      await settle()
      expect(isBeside(wikiCopy.confirm.promotion)).toBe(true)
      expect(text()).not.toContain(wikiCopy.cost)
      await press(wikiCopy.confirm.promotion)
      expect(screen.getByRole('heading', { name: '已写入知识库' })).toBeVisible()
      expect(text()).not.toContain(wikiCopy.checkFirst)
    })

    it('is also shown for a capture, and goes away when the result is found', async () => {
      wiki.latestCapture.auto = () => inboxReceipt(running)
      await open('inbox', REPOSITORY_TARGET)
      expect(isBeside(wikiCopy.prepareNew)).toBe(true)
      wiki.latestCapture.auto = () => inboxReceipt()
      await press(wikiStatusCopy.recheck)
      expect(text()).not.toContain(wikiCopy.checkFirst)
    })

    it('is not shown when the last result is known or was canceled', async () => {
      for (const last of [promotionReceipt(), skippedPromotion(), null]) {
        wiki.latest.auto = () => last
        await open()
        expect(text()).not.toContain(wikiCopy.checkFirst)
        act(() => services.shell.closeDialog())
      }
    })
  })

  it('says that nothing was written when it is closed while it reads (N3)', async () => {
    wiki.latest.auto = null
    await open()
    await press(wikiCopy.cancel)
    expect(textOf(services.shell.getSnapshot().message!.text)).toBe(wikiCopy.canceled)
  })
})
