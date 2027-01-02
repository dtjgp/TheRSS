// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import { beforeEach, expect, it } from 'vitest'
import type { DashboardItem } from '../../../../shared/api'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { listCopy, readerCopy } from '../copy/common'
import { resultItem, snapshotOf } from './discover.testSupport'
import {
  button,
  fake,
  resetPage,
  rows,
  services,
  settle,
  show,
  text,
  user
} from './discoverPage.testSupport'

/**
 * Another program can write another paper to the stored row of a result. The row shows what the
 * search found, and its marks are those of the work that the search named.
 */
const FOUND = resultItem('2612.00001')
const { externalId, ...stored } = resultItem('2612.00777', { id: FOUND.id, title: 'Another paper' })
const OTHER = { ...stored, triageState: 'saved' } as unknown as DashboardItem
const [KEY, OTHER_KEY] = [arxivKey('2612.00001'), arxivKey('2612.00777')]

beforeEach(resetPage)

it('shows and changes the found paper when the stored row became another one', async () => {
  expect(externalId).toBe('2612.00777v1')
  fake.library.put(KEY, { marks: { saved: true } })
  fake.library.put(OTHER_KEY, { marks: { queued: true, dismissed: true } })
  fake.local.auto = () => ({ kind: 'saved', item: OTHER })
  await show(snapshotOf('one', 'first question', [FOUND]))
  const row = button(FOUND.title).closest('li')!
  expect(row).toHaveTextContent('arXiv 2612.00001')
  expect(row).toHaveTextContent('标题')
  expect(row).not.toHaveTextContent('2612.00777')
  expect(text('Another paper')).toBeNull()
  expect(button(listCopy.unsave)).toHaveAttribute('aria-pressed', 'true')
  expect(button(listCopy.queue)).toHaveAttribute('aria-pressed', 'false')

  await user.click(button(listCopy.queue))
  await user.click(button(listCopy.unsave))
  await user.click(button(readerCopy.dismiss))
  await settle()
  expect(rows()).toEqual([])
  await act(() => services.undo.run())
  await settle()
  expect(rows()).toEqual([FOUND.id])
  const origin = { kind: 'session', sessionId: 'one', itemId: FOUND.id }
  expect(fake.library.changes()).toMatchObject([
    { key: KEY, origin, mark: 'queued', value: true },
    { key: KEY, origin, mark: 'saved', value: false },
    { key: KEY, origin, mark: 'dismissed', value: true }
  ])
  expect(fake.library.marks(KEY)).toMatchObject({ saved: false, queued: true, dismissed: false })
  expect(fake.library.marks(OTHER_KEY)).toMatchObject({ queued: true, dismissed: true })
  // The row never reads the stored record, so it cannot show it.
  expect(fake.local.count).toBe(0)
  expect(screen.queryByRole('region', { name: readerCopy.paperRegion })).toBeNull()
})
