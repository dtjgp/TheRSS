import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardItem, TheRSSApi } from '../../../../shared/api'
import { createServices, type AppServices } from '../app/services'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { pressStar } from '../app/services.testSupport'
import type { ItemTarget } from '../app/triage'
import { textOf } from '../copy/language'
import { wikiCopy } from '../copy/wiki'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import {
  blockedPromotion,
  FakeWiki,
  inboxPreview,
  inboxReceipt,
  PAPER_TARGET,
  paperItem,
  previewId,
  promotionPreview,
  promotionReceipt,
  REPOSITORY_TARGET,
  skippedInbox,
  skippedPromotion
} from './wiki.testSupport'
import type { WikiWrite, WikiWriteKind } from './wikiWrites'

const OTHER_TARGET: ItemTarget = {
  ...PAPER_TARGET,
  itemId: 'arxiv:2601.00002v1',
  externalId: '2601.00002v1',
  title: 'Quantized Attention'
}

/** Like the real record, it has no identifier of its own. */
const savedPaper = (extra: Partial<DashboardItem> = {}): DashboardItem =>
  ({ ...paperItem, externalId: undefined, ...extra }) as unknown as DashboardItem

describe('a write to the wiki', () => {
  let wiki: FakeWiki
  let services: AppServices
  const message = () => {
    const { message } = services.shell.getSnapshot()
    return message ? textOf(message.text) : undefined
  }
  const setUp = (answers: Partial<TheRSSApi> = {}) => {
    services = createServices(wiki.api(answers))
  }
  const begin = async (kind: WikiWriteKind = 'promotion', target = PAPER_TARGET) => {
    const write = services.wikiWrites.begin(kind, target)
    write.start()
    await flush()
    return write
  }
  const step = (write: WikiWrite) => write.getSnapshot().step
  /** A write whose preview is ready. */
  const previewed = async () => {
    const write = await begin()
    write.prepare()
    await flush()
    expect(step(write)).toMatchObject({ name: 'preview', expired: false })
    return write
  }

  beforeEach(() => {
    wiki = new FakeWiki()
    setUp()
  })
  afterEach(() => vi.useRealTimers())

  describe('preparation', () => {
    it('starts a promotion only on request, and an Inbox capture at once', async () => {
      const promotion = await begin()
      expect(step(promotion)).toEqual({ name: 'start' })
      expect(wiki.preview.count).toBe(0)
      promotion.prepare()
      await flush()
      expect(wiki.preview.last.args).toEqual([PAPER_TARGET.itemId, 'session-1'])

      const capture = await begin('inbox', REPOSITORY_TARGET)
      expect(step(capture)).toMatchObject({ name: 'preview' })
      expect(wiki.previewCapture.last.args).toEqual([REPOSITORY_TARGET.itemId, 'session-1'])
    })

    it('leaves the session out for a saved item and for an item without a session', async () => {
      wiki.saved = savedPaper()
      await previewed()
      expect(wiki.preview.last.args).toEqual([PAPER_TARGET.itemId])
      wiki.saved = null
      const write = await begin('inbox', { ...REPOSITORY_TARGET, sessionId: null })
      expect(step(write).name).toBe('preview')
      expect(wiki.previewCapture.last.args).toEqual([REPOSITORY_TARGET.itemId])
    })

    it('sends nothing when the local record cannot be confirmed or is in use', async () => {
      setUp({ getLocalResearch: () => Promise.reject(new Error('/Users/someone/private')) })
      const unknown = await begin()
      unknown.prepare()
      await flush()
      expect(step(unknown)).toEqual({ name: 'not-prepared', reason: 'unknown' })

      const reader = new FakeReader()
      reader.library.change.auto = null
      services = createServices(wiki.api({}, reader))
      const { itemId } = PAPER_TARGET
      await pressStar(services, { itemId, workKey: arxivKey('2601.00001') })
      const busy = await begin()
      busy.prepare()
      await flush()
      expect(step(busy)).toEqual({ name: 'not-prepared', reason: 'busy' })
      expect(wiki.preview.count).toBe(0)
    })

    it('keeps a failed preparation and prepares again on request', async () => {
      wiki.preview.auto = null
      const write = await begin()
      write.prepare()
      write.prepare()
      await flush()
      expect(wiki.preview.count).toBe(1)
      wiki.preview.last.fail()
      await flush()
      expect(step(write)).toEqual({ name: 'not-prepared', reason: 'failed' })
      write.close()
      expect(message()).toBeUndefined()

      wiki.preview.auto = () => promotionPreview()
      const again = await begin()
      again.prepare()
      await flush()
      expect(step(again).name).toBe('preview')
    })

    it('never shows the preview of another item', async () => {
      wiki.preview.auto = () => promotionPreview({ itemId: OTHER_TARGET.itemId })
      const write = await begin()
      write.prepare()
      await flush()
      expect(step(write)).toEqual({ name: 'not-prepared', reason: 'changed' })
      expect(wiki.cancel.last.args).toBe(previewId(1))
    })
  })

  describe('closing', () => {
    it('cancels the late preview of a closed dialog; the next dialog does not see it', async () => {
      wiki.preview.auto = null
      const first = await begin()
      first.prepare()
      await flush()
      first.close()
      expect(message()).toBe(wikiCopy.canceled)

      const second = await begin('promotion', OTHER_TARGET)
      second.prepare()
      await flush()
      expect(wiki.preview.count).toBe(2)
      wiki.preview.calls[0]!.reply(promotionPreview({ previewId: previewId(7) }))
      await flush()
      expect(step(second)).toEqual({ name: 'preparing' })
      expect(wiki.cancel.calls.map(({ args }) => args)).toEqual([previewId(7)])
      wiki.preview.calls[1]!.reply(
        promotionPreview({
          itemId: OTHER_TARGET.itemId,
          arxivId: '2601.00002',
          previewId: previewId(8)
        })
      )
      await flush()
      expect(step(second)).toMatchObject({ preview: { previewId: previewId(8) } })
      expect(step(first)).toEqual({ name: 'preparing' })
      expect(wiki.cancel.count).toBe(1)
    })

    it('does not prepare the same item twice at the same time', async () => {
      wiki.preview.auto = null
      wiki.cancel.auto = null
      const first = await begin()
      first.prepare()
      await flush()
      first.close()
      const second = await begin()
      expect(second.getSnapshot()).toMatchObject({ step: { name: 'start' }, ending: true })
      second.prepare()
      await flush()
      expect(wiki.preview.count).toBe(1)
      wiki.preview.last.reply(promotionPreview())
      await flush()
      expect(second.getSnapshot().ending).toBe(true)
      wiki.cancel.last.fail()
      await flush()
      expect(second.getSnapshot().ending).toBe(false)
      second.prepare()
      await flush()
      expect(wiki.preview.count).toBe(2)
    })

    it('lets a capture wait for the old preparation and go on by itself', async () => {
      wiki.previewCapture.auto = null
      const first = await begin('inbox', REPOSITORY_TARGET)
      first.close()
      const second = await begin('inbox', REPOSITORY_TARGET)
      expect(second.getSnapshot()).toMatchObject({ step: { name: 'preparing' }, ending: true })
      const third = await begin('inbox', REPOSITORY_TARGET)
      second.close()
      expect(wiki.previewCapture.count).toBe(1)
      wiki.previewCapture.last.fail()
      await flush()
      // The second dialog was closed before its turn, so it never asked.
      expect(wiki.previewCapture.count).toBe(2)
      expect(third.getSnapshot()).toMatchObject({ step: { name: 'preparing' }, ending: false })
    })

    it('sends no request when the dialog closes while the record is still checked', async () => {
      let answer = () => {}
      setUp({ getLocalResearch: () => new Promise((done) => (answer = () => done(null))) })
      const write = await begin()
      write.prepare()
      await flush()
      write.close()
      answer()
      await flush()
      expect(wiki.preview.count).toBe(0)
    })

    it('cancels a ready preview once and says that nothing was written', async () => {
      const write = await previewed()
      write.close()
      write.close()
      await flush()
      expect(wiki.cancel.calls.map(({ args }) => args)).toEqual([previewId(1)])
      expect(message()).toBe(wikiCopy.canceled)
      write.confirm()
      write.prepare()
      await flush()
      expect(wiki.confirm.count).toBe(0)
      expect(wiki.preview.count).toBe(1)
    })

    it('has nothing to cancel for a preview that cannot be written', async () => {
      wiki.preview.auto = () => blockedPromotion('Codex CLI was not found')
      const write = await begin()
      write.prepare()
      await flush()
      write.confirm()
      write.close()
      await flush()
      expect(wiki.confirm.count).toBe(0)
      expect(wiki.cancel.count).toBe(0)
      expect(message()).toBeUndefined()
    })
  })

  describe('confirmation', () => {
    it('writes once and cannot be closed until the answer arrives', async () => {
      wiki.confirm.auto = null
      const write = await previewed()
      expect(write.canClose()).toBe(true)
      write.confirm()
      write.confirm()
      expect(write.canClose()).toBe(false)
      expect(step(write).name).toBe('writing')
      expect(wiki.confirm.calls.map(({ args }) => args)).toEqual([previewId(1)])
      expect(wiki.status).not.toHaveBeenCalled()

      const receipt = promotionReceipt()
      wiki.confirm.last.reply(receipt)
      await flush()
      expect(step(write)).toEqual({ name: 'written', receipt })
      expect(write.canClose()).toBe(true)
      expect(wiki.status).toHaveBeenCalledExactlyOnceWith({
        arxivIds: ['2601.00001'],
        refresh: true
      })
      write.confirm()
      write.close()
      await flush()
      expect(wiki.confirm.count).toBe(1)
      expect(wiki.cancel.count).toBe(0)
      expect(message()).toBeUndefined()
    })

    it.each([
      ['an error', () => Promise.reject(new Error('/Users/someone/private'))],
      ['a receipt that is not final', () => promotionReceipt({ status: 'running' })],
      ['the receipt of another item', () => promotionReceipt({ itemId: 'arxiv:other' })]
    ])('does not know the result after %s, and checks the wiki again', async (_name, answer) => {
      wiki.confirm.auto = answer
      const write = await previewed()
      write.confirm()
      await flush()
      expect(step(write)).toMatchObject({
        name: 'no-answer',
        preview: { previewId: previewId(1) }
      })
      expect(wiki.status).toHaveBeenCalledOnce()
      expect(wiki.confirm.count).toBe(1)
    })

    it('has no wiki status to check after a capture', async () => {
      const write = await begin('inbox', REPOSITORY_TARGET)
      write.confirm()
      await flush()
      expect(step(write)).toEqual({ name: 'written', receipt: inboxReceipt() })
      expect(wiki.status).not.toHaveBeenCalled()
    })
  })

  it('refuses an expired preview and replaces it on request', async () => {
    const write = await previewed()
    write.close()
    vi.useFakeTimers()
    const expiring = services.wikiWrites.begin('promotion', PAPER_TARGET)
    expiring.start()
    await vi.advanceTimersByTimeAsync(1)
    wiki.preview.auto = () => promotionPreview({ previewId: previewId(3) })
    expiring.prepare()
    await vi.advanceTimersByTimeAsync(1)
    expect(step(expiring)).toMatchObject({ name: 'preview', expired: false })
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect(step(expiring)).toMatchObject({ name: 'preview', expired: true })
    expiring.confirm()
    expect(wiki.confirm.count).toBe(0)

    wiki.preview.auto = () => promotionPreview({ previewId: previewId(4) })
    expiring.prepare()
    await vi.advanceTimersByTimeAsync(1)
    expect(step(expiring)).toMatchObject({ expired: false, preview: { previewId: previewId(4) } })
    expect(wiki.cancel.last.args).toBe(previewId(3))
    // A sleeping computer runs no timer, so the time is compared once more.
    vi.setSystemTime(Date.now() + 31 * 60_000)
    expiring.confirm()
    expect(step(expiring)).toMatchObject({ name: 'preview', expired: true })
    expect(wiki.confirm.count).toBe(0)
  })

  describe('the last result', () => {
    it('is shown before a new preview, also for a capture', async () => {
      const receipt = promotionReceipt({ status: 'partial', evidenceTier: 'partial' })
      wiki.latest.auto = () => receipt
      const promotion = await begin()
      expect(promotion.getSnapshot()).toMatchObject({ step: { name: 'start' }, last: receipt })
      promotion.close()
      expect(message()).toBeUndefined()

      wiki.latestCapture.auto = () => inboxReceipt()
      const capture = await begin('inbox', REPOSITORY_TARGET)
      expect(capture.getSnapshot()).toMatchObject({ step: { name: 'start' }, last: inboxReceipt() })
      expect(wiki.previewCapture.count).toBe(0)
      capture.prepare()
      await flush()
      expect(step(capture).name).toBe('preview')
    })

    it('is left out when the write was canceled', async () => {
      wiki.latest.auto = skippedPromotion
      expect((await begin()).getSnapshot()).toMatchObject({ last: null, lastFailed: false })
    })

    it('is not taken for “none” when it cannot be read', async () => {
      wiki.latestCapture.auto = () => Promise.reject(new Error('/Users/someone/private'))
      const write = await begin('inbox', REPOSITORY_TARGET)
      expect(write.getSnapshot()).toMatchObject({ step: { name: 'start' }, lastFailed: true })
      expect(wiki.previewCapture.count).toBe(0)
    })

    it('is dropped when it arrives after closing, which says that nothing was written', async () => {
      wiki.latestCapture.auto = null
      const write = await begin('inbox', REPOSITORY_TARGET)
      expect(step(write)).toEqual({ name: 'reading' })
      write.close()
      expect(message()).toBe(wikiCopy.canceled)
      wiki.latestCapture.last.reply(null)
      await flush()
      expect(wiki.previewCapture.count).toBe(0)
    })
  })

  describe('an old preparation of the same item (R1)', () => {
    const blocked = () =>
      promotionReceipt({ status: 'blocked', evidenceTier: 'partial', createdPaths: [] })
    it('is settled before the last result is read, so a canceled one replaces it', async () => {
      wiki.latest.auto = blocked
      wiki.preview.auto = null
      wiki.cancel.auto = null
      const first = await begin()
      first.prepare()
      await flush()
      first.close()
      const second = await begin()
      const reads = wiki.latest.count
      expect(second.getSnapshot()).toMatchObject({ last: null, ending: true })
      wiki.preview.last.reply(promotionPreview())
      await flush()
      expect(wiki.latest.count).toBe(reads)
      wiki.latest.auto = null
      wiki.cancel.last.reply(skippedPromotion())
      await flush()
      // Not before its reply is here may a new preview be prepared.
      expect(wiki.latest.count).toBe(reads + 1)
      expect(second.getSnapshot()).toMatchObject({ last: null, ending: true })
      second.prepare()
      await flush()
      expect(wiki.preview.count).toBe(1)
      wiki.latest.last.reply(skippedPromotion())
      await flush()
      expect(second.getSnapshot()).toMatchObject({ step: { name: 'start' }, last: null })
      expect(second.getSnapshot().ending).toBe(false)
    })

    it('gives its result only to the dialog that is open now', async () => {
      wiki.preview.auto = null
      const first = await begin()
      first.prepare()
      await flush()
      first.close()
      const second = await begin()
      second.close()
      const third = await begin()
      const reads = wiki.latest.count
      wiki.latest.auto = blocked
      wiki.preview.last.reply(promotionPreview())
      await flush()
      expect(wiki.latest.count).toBe(reads + 1)
      expect(second.getSnapshot().last).toBeNull()
      expect(third.getSnapshot()).toMatchObject({ last: blocked(), ending: false })
    })

    it('is settled before a capture goes on by itself, and only once', async () => {
      wiki.previewCapture.auto = null
      const first = await begin('inbox', REPOSITORY_TARGET)
      first.close()
      const second = await begin('inbox', REPOSITORY_TARGET)
      wiki.latestCapture.auto = null
      const reads = wiki.latestCapture.count
      wiki.previewCapture.last.reply(inboxPreview())
      await flush()
      expect(wiki.cancelCapture.count).toBe(1)
      expect(wiki.latestCapture.count).toBe(reads + 1)
      expect(wiki.previewCapture.count).toBe(1)
      wiki.latestCapture.last.reply(inboxReceipt({ status: 'skipped', evidenceTier: 'partial' }))
      await flush()
      expect(wiki.previewCapture.count).toBe(2)
      expect(step(second)).toEqual({ name: 'preparing' })
    })

    it('leaves a capture at its last result when there is one after all', async () => {
      wiki.previewCapture.auto = null
      const first = await begin('inbox', REPOSITORY_TARGET)
      first.close()
      const second = await begin('inbox', REPOSITORY_TARGET)
      wiki.latestCapture.auto = () => inboxReceipt()
      wiki.previewCapture.last.fail()
      await flush()
      expect(second.getSnapshot()).toMatchObject({ step: { name: 'start' }, last: inboxReceipt() })
      expect(wiki.previewCapture.count).toBe(1)
    })
  })

  describe('a last result that is not final or not of this item (R2, N2)', () => {
    const running = { status: 'running', evidenceTier: 'pending', completedAt: null } as const
    const cases = [
      ['promotion', 'running', promotionReceipt(running)],
      ['promotion', 'of another item', promotionReceipt({ itemId: OTHER_TARGET.itemId })],
      ['promotion', 'of the other kind', inboxReceipt({ itemId: PAPER_TARGET.itemId })],
      ['inbox', 'running', inboxReceipt(running)],
      ['inbox', 'of another item', inboxReceipt({ itemId: 'github:example/other' })],
      ['inbox', 'of the other kind', promotionReceipt({ itemId: REPOSITORY_TARGET.itemId })]
    ] as const
    it.each(cases)('is unknown for a %s that is %s', async (kind, _name, receipt) => {
      const latest = kind === 'promotion' ? wiki.latest : wiki.latestCapture
      latest.auto = () => receipt as never
      const target = kind === 'promotion' ? PAPER_TARGET : REPOSITORY_TARGET
      const write = await begin(kind, target)
      expect(write.getSnapshot()).toMatchObject({
        step: { name: 'start' },
        last: null,
        lastUnknown: true
      })
      expect(wiki.previewCapture.count).toBe(0)
      write.close()
      expect(message()).toBeUndefined()
    })

    it.each(['promotion', 'inbox'] as const)('can be checked again for a %s', async (kind) => {
      const isPromotion = kind === 'promotion'
      const latest = isPromotion ? wiki.latest : wiki.latestCapture
      const final = isPromotion ? promotionReceipt() : inboxReceipt()
      latest.auto = () => ({ ...final, ...running }) as never
      const write = await begin(kind, isPromotion ? PAPER_TARGET : REPOSITORY_TARGET)
      wiki.status.mockClear()
      write.recheck()
      await flush()
      expect(write.getSnapshot()).toMatchObject({ lastUnknown: true, recheck: 'unchanged' })
      expect(wiki.status).toHaveBeenCalledTimes(isPromotion ? 1 : 0)
      latest.auto = null
      write.recheck()
      write.recheck()
      write.prepare()
      await flush()
      expect(latest.count).toBe(3)
      expect(write.getSnapshot()).toMatchObject({ step: { name: 'start' }, recheck: 'running' })
      latest.last.reply(final as never)
      await flush()
      expect(write.getSnapshot()).toMatchObject({
        last: final,
        lastUnknown: false,
        recheck: 'idle'
      })
      expect(wiki.preview.count + wiki.previewCapture.count).toBe(0)
    })
  })

  describe('the receipt of a confirmation (N2)', () => {
    const other = 'c'.repeat(64)
    it.each([
      ['another source', promotionReceipt({ sourceHash: other })],
      ['other rules', promotionReceipt({ contractHash: other })],
      ['another paper', promotionReceipt({ arxivId: '2601.00002' })],
      ['a capture', inboxReceipt({ itemId: PAPER_TARGET.itemId })]
    ])('is unknown when it names %s', async (_name, receipt) => {
      wiki.confirm.auto = () => receipt as never
      const write = await previewed()
      write.confirm()
      await flush()
      expect(step(write).name).toBe('no-answer')
    })

    it.each([
      ['another source', inboxReceipt({ sourceHash: other })],
      ['other rules', inboxReceipt({ contractHash: other })],
      ['another place', inboxReceipt({ source: 'huggingface' })],
      ['a promotion', promotionReceipt({ itemId: REPOSITORY_TARGET.itemId })]
    ])('is unknown for a capture when it names %s', async (_name, receipt) => {
      wiki.confirmCapture.auto = () => receipt as never
      const write = await begin('inbox', REPOSITORY_TARGET)
      write.confirm()
      await flush()
      expect(step(write).name).toBe('no-answer')
    })

    it('can be found later, but an older or another receipt does not count', async () => {
      wiki.confirmCapture.auto = () => Promise.reject(new Error('failed'))
      const write = await begin('inbox', REPOSITORY_TARGET)
      write.confirm()
      await flush()
      const later = new Date(Date.now() + 1_000).toISOString()
      for (const receipt of [
        inboxReceipt(),
        inboxReceipt({ completedAt: later, sourceHash: other }),
        inboxReceipt({ status: 'running', completedAt: null }),
        null
      ]) {
        wiki.latestCapture.auto = () => receipt
        write.recheck()
        await flush()
        expect(write.getSnapshot()).toMatchObject({
          step: { name: 'no-answer' },
          recheck: 'unchanged'
        })
      }
      wiki.latestCapture.auto = () => Promise.reject(new Error('failed'))
      write.recheck()
      await flush()
      expect(step(write).name).toBe('no-answer')
      const receipt = inboxReceipt({ completedAt: later })
      wiki.latestCapture.auto = () => receipt
      write.recheck()
      await flush()
      expect(step(write)).toEqual({ name: 'written', receipt })
      expect(wiki.confirmCapture.count).toBe(1)
    })
  })

  describe('a receipt that was there before the confirmation (R4)', () => {
    /** The clock of the computer was turned back, so an old receipt looks newer than the write. */
    const completedAt = '2099-01-01T00:00:00.000Z'
    const cases = [
      ['promotion', 'completed', promotionReceipt({ id: 'old', completedAt })],
      ['promotion', 'skipped', { ...skippedPromotion(), id: 'old', completedAt }],
      ['inbox', 'completed', inboxReceipt({ id: 'old', completedAt })],
      ['inbox', 'skipped', skippedInbox({ id: 'old', completedAt })]
    ] as const
    const methods = (kind: WikiWriteKind) =>
      kind === 'promotion'
        ? { latest: wiki.latest, confirm: wiki.confirm, target: PAPER_TARGET }
        : {
            latest: wiki.latestCapture,
            confirm: wiki.confirmCapture,
            target: REPOSITORY_TARGET
          }
    /** The answer of the confirmation is lost. */
    const lost = async (kind: WikiWriteKind) => {
      const { confirm, target } = methods(kind)
      confirm.auto = () => Promise.reject(new Error('failed')) as never
      const write = await begin(kind, target)
      if (step(write).name === 'start') write.prepare()
      await flush()
      write.confirm()
      await flush()
      expect(step(write).name).toBe('no-answer')
      return write
    }
    const recheck = async (write: WikiWrite) => {
      write.recheck()
      await flush()
      return write.getSnapshot()
    }
    const unknown = { step: { name: 'no-answer' }, recheck: 'unchanged' }

    it.each(cases)('is not the result of a refused %s when it is %s', async (kind, _name, old) => {
      const { latest, confirm } = methods(kind)
      latest.auto = () => old as never
      expect(await recheck(await lost(kind))).toMatchObject(unknown)
      expect(confirm.count).toBe(1)
    })

    it.each(cases)(
      'does not hide the real result of a %s when it is %s',
      async (kind, _name, old) => {
        const { latest } = methods(kind)
        latest.auto = () => old as never
        const write = await lost(kind)
        const receipt = {
          ...(kind === 'promotion' ? promotionReceipt() : inboxReceipt()),
          completedAt
        }
        latest.auto = () => ({ ...receipt, id: 'new' }) as never
        expect((await recheck(write)).step).toMatchObject({
          name: 'written',
          receipt: { id: 'new' }
        })
      }
    )

    it('is also known when it was left by an expired preview of the same dialog', async () => {
      wiki.preview.auto = () => promotionPreview({ expiresAt: '2026-01-01T00:00:00.000Z' })
      const write = await begin()
      write.prepare()
      await flush()
      await new Promise((done) => setTimeout(done, 5))
      expect(step(write)).toMatchObject({ name: 'preview', expired: true })
      wiki.latest.auto = () => ({ ...skippedPromotion(), id: 'of the expired one', completedAt })
      wiki.preview.auto = () => promotionPreview()
      wiki.confirm.auto = () => Promise.reject(new Error('failed'))
      write.prepare()
      await flush()
      write.confirm()
      await flush()
      expect(await recheck(write)).toMatchObject(unknown)
    })

    it('is read again before the preparation when it could not be read', async () => {
      wiki.latest.auto = () => Promise.reject(new Error('failed'))
      const write = await begin()
      const old = promotionReceipt({ id: 'old', completedAt })
      wiki.latest.auto = () => old
      wiki.confirm.auto = () => Promise.reject(new Error('failed'))
      write.prepare()
      await flush()
      write.confirm()
      await flush()
      expect(await recheck(write)).toMatchObject(unknown)
      wiki.latest.auto = () => ({ ...old, id: 'new' })
      expect((await recheck(write)).step.name).toBe('written')
    })

    it('leaves every later receipt uncertain when it could never be read', async () => {
      wiki.latest.auto = () => Promise.reject(new Error('failed'))
      const write = await lost('promotion')
      wiki.latest.auto = () => promotionReceipt({ completedAt })
      expect(await recheck(write)).toMatchObject(unknown)
    })

    const audit = 'Automation_Conversations/another.md'
    it.each([
      ['promotion', 'audit', promotionReceipt({ completedAt, auditPath: audit })],
      ['promotion', 'note', promotionReceipt({ completedAt, notePath: 'Topics/another.md' })],
      ['promotion', 'changed file', promotionReceipt({ completedAt, updatedPaths: ['other.md'] })],
      ['inbox', 'audit', inboxReceipt({ completedAt, auditPath: audit })],
      ['inbox', 'new file', inboxReceipt({ completedAt, createdPaths: ['Inbox/another.md'] })]
    ] as const)(
      'is not of this %s when its %s is not in the preview',
      async (kind, _name, receipt) => {
        const { latest, confirm, target } = methods(kind)
        const write = await lost(kind)
        latest.auto = () => receipt as never
        expect(await recheck(write)).toMatchObject(unknown)

        confirm.auto = () => receipt as never
        latest.auto = () => null
        const direct = await begin(kind, target)
        if (kind === 'promotion') direct.prepare()
        await flush()
        direct.confirm()
        await flush()
        expect(step(direct).name).toBe('no-answer')
      }
    )
  })

  it.each([null, undefined])('takes the answer %s for an unknown result (N6)', async (nothing) => {
    wiki.confirm.auto = () => nothing as never
    const write = await previewed()
    write.confirm()
    await flush()
    expect(step(write).name).toBe('no-answer')
    expect(write.canClose()).toBe(true)
    wiki.latest.auto = () => nothing as never
    write.recheck()
    await flush()
    expect(write.getSnapshot()).toMatchObject({
      step: { name: 'no-answer' },
      recheck: 'unchanged'
    })
  })

  describe('the content of the preview (R3)', () => {
    it('gives the title, from the saved record and then from the preview to the result', async () => {
      wiki.saved = savedPaper({ title: 'Saved title' })
      wiki.preview.auto = null
      const write = await begin()
      expect(write.getSnapshot().title).toBe(PAPER_TARGET.title)
      write.prepare()
      await flush()
      expect(write.getSnapshot().title).toBe('Saved title')
      wiki.preview.last.reply(promotionPreview({ title: 'Title in the preview' }))
      await flush()
      write.confirm()
      await flush()
      expect(step(write).name).toBe('written')
      expect(write.getSnapshot().title).toBe('Title in the preview')
    })

    it('is not requested when the saved record has another version', async () => {
      wiki.saved = savedPaper({ url: 'https://arxiv.org/abs/2601.00001v3' })
      const write = await begin()
      write.prepare()
      await flush()
      expect(step(write)).toEqual({ name: 'not-prepared', reason: 'changed' })
      write.prepare()
      await flush()
      expect(wiki.preview.count).toBe(0)
    })

    it.each([
      ['promotion', promotionPreview({ arxivId: '2601.00002' })],
      ['inbox', inboxPreview({ kind: 'article' })]
    ] as const)('is canceled when a %s is about something else', async (kind, preview) => {
      const isPromotion = kind === 'promotion'
      wiki.preview.auto = () => preview as never
      wiki.previewCapture.auto = () => preview as never
      const write = await begin(kind, isPromotion ? PAPER_TARGET : REPOSITORY_TARGET)
      write.prepare()
      await flush()
      expect(step(write)).toEqual({ name: 'not-prepared', reason: 'changed' })
      const cancel = isPromotion ? wiki.cancel : wiki.cancelCapture
      expect(cancel.calls.map(({ args }) => args)).toEqual([preview.previewId])
      write.prepare()
      await flush()
      expect(wiki.preview.count + wiki.previewCapture.count).toBe(1)
    })
  })
})
