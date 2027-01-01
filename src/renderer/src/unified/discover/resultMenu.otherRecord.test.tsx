// @vitest-environment jsdom

import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DashboardItem } from '../../../../shared/api'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { listCopy, readerCopy } from '../copy/common'
import { resultItem, snapshotOf } from './discover.testSupport'
import {
  button,
  fake,
  resetPage,
  services,
  settle,
  show,
  text,
  user
} from './discoverPage.testSupport'

/**
 * Another program can write another paper to the stored row of a result. The row and its menu show
 * and use what the search found, and the marks of the work that the search named.
 */
const FOUND = resultItem('2612.00001')
const { externalId, ...stored } = resultItem('2612.00777', { id: FOUND.id, title: 'Another paper' })
const OTHER = { ...stored, triageState: 'saved' } as unknown as DashboardItem

beforeEach(resetPage)
afterEach(() => vi.restoreAllMocks())

it('acts on the found paper when the stored row became another one', async () => {
  expect(externalId).toBe('2612.00777v1')
  fake.library.put(arxivKey('2612.00001'), { marks: { saved: true } })
  fake.library.put(arxivKey('2612.00777'), { marks: { dismissed: true } })
  fake.local.auto = () => ({ kind: 'saved', item: OTHER })
  await show(snapshotOf('one', 'first question', [FOUND]))
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  const choose = async (name: string) => {
    fireEvent.contextMenu(button(FOUND.title))
    await settle()
    await user.click(screen.getByRole('menuitem', { name }))
    await settle()
  }
  expect(button(listCopy.unsave)).toHaveAttribute('aria-pressed', 'true')

  await choose(readerCopy.openOriginal)
  expect(open.mock.lastCall?.[0]).toBe(FOUND.url)
  await choose(readerCopy.copyNumber)
  expect(writeText).toHaveBeenLastCalledWith(FOUND.externalId)
  await choose(listCopy.queue)
  expect(fake.library.change.last.args).toMatchObject({
    key: arxivKey('2612.00001'),
    origin: { kind: 'session', sessionId: 'one', itemId: FOUND.id }
  })
  expect(fake.library.marks(arxivKey('2612.00777'))).toMatchObject({ queued: false })

  // The wiki is asked for the found paper only.
  expect(fake.wiki.calls.flatMap(({ args }) => args.arxivIds)).not.toContain('2612.00777')
  expect(button(FOUND.title)).toBeVisible()
  expect(text('Another paper')).toBeNull()
  expect(services.shell.getSnapshot().message?.text).not.toContain('Another paper')
})
