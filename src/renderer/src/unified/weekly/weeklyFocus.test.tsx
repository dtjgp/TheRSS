// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppServices } from '../app/services'
import { weeklyCopy } from '../copy/weekly'
import { listCopy, PAGE_NAMES, readerCopy } from '../copy/common'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { edition, FIRST, paper, report, SECOND, tokenFor } from '../today/today.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

/** The search field and the commands belong to another step. */
const seen = vi.hoisted(() => ({ services: null as unknown }))
vi.mock('../commands/useAppCommands', () => ({
  useAppCommands: (services: unknown) => {
    seen.services = services
  }
}))
vi.mock('../search/SearchBox', () => ({ SearchBox: () => <input aria-label="Search" /> }))
beforeEach(() => {
  seen.services = null
})

const list = () => within(screen.getByRole('region', { name: listCopy.region }))
const reader = () => within(screen.getByRole('region', { name: readerCopy.paperRegion }))
const older = () => list().getByRole('button', { name: weeklyCopy.previous })
const search = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Search' })
const paperTitle = () => reader().getByRole('heading', { level: 1 })
const changed = () => reader().getByRole('heading', { name: readerCopy.weeklyChangedHeading })

/** Both papers are read already, so opening one writes nothing. */
async function openWeekly() {
  const synthetic = new FakeReader()
  synthetic.mark({ [FIRST]: { read: true }, [SECOND]: { read: true } })
  const app = renderApp(synthetic)
  await act(flush)
  await app.user.click(screen.getByRole('button', { name: PAGE_NAMES.weekly }))
  await act(flush)
  return { ...app, synthetic }
}

/** Opens the first paper. Its reply waits, and then says that the edition has changed. */
async function openWaiting() {
  const app = await openWeekly()
  const { synthetic, user } = app
  synthetic.report.auto = null
  await user.click(list().getByRole('button', { name: new RegExp(`^Paper ${FIRST}`, 'u') }))
  expect(paperTitle()).toHaveFocus()
  const answer = () =>
    act(async () => {
      synthetic.report.last.reply(
        report(edition({ kind: 'weekly', papers: [paper(FIRST)], editionToken: tokenFor('b') }))
      )
      await flush()
    })
  return { ...app, answer }
}

describe('a late reply on the weekly page', () => {
  it('leaves the focus on the button for the edition before', async () => {
    const { answer } = await openWaiting()
    act(() => older().focus())
    await answer()
    expect(changed()).toBeVisible()
    expect(older()).toHaveFocus()
  })

  it('leaves the text, the selection and the focus of the search field', async () => {
    const { answer, synthetic, user } = await openWaiting()
    await user.click(search())
    await user.type(search(), 'second query')
    search().setSelectionRange(2, 6)
    await answer()
    expect(changed()).toBeVisible()
    expect(search()).toHaveFocus()
    expect(search()).toHaveValue('second query')
    expect([search().selectionStart, search().selectionEnd]).toEqual([2, 6])
    expect(synthetic.library.change.count).toBe(0)
  })

  it('moves the focus to the new title when the user stayed in the reader', async () => {
    const { answer } = await openWaiting()
    await answer()
    expect(changed()).toHaveFocus()
  })
})

it('leaves the focus on a control of the page when a paper opens that was not chosen there', async () => {
  await openWeekly()
  act(() => older().focus())
  act(() => (seen.services as AppServices).weekly.openPaper(SECOND))
  await act(flush)
  expect(paperTitle()).toHaveTextContent(SECOND)
  expect(older()).toHaveFocus()
})
