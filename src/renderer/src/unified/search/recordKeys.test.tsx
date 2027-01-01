// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { DashboardItem } from '../../../../shared/api'
import type { LocalResearchRecord, LocalResearchTarget } from '../../../../shared/localResearch'
import type { AnalysisArtifactState } from '../../../../shared/models'
import type { WorkKey } from '../../../../shared/library'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import type { AppServices } from '../app/services'
import { recordCopy } from '../copy/search'
import { libraryCopy, listCopy } from '../copy/common'
import { FakeMethod, FakeReader, flush } from '../today/fakeReader.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

const seen = vi.hoisted(() => ({ services: null as unknown }))
vi.mock('../commands/useAppCommands', () => ({
  useAppCommands: (services: unknown) => {
    seen.services = services
  }
}))
vi.mock('../paper/analysis/AnalysisTab', () => ({
  AnalysisTab: ({ analysisId }: { readonly analysisId?: string }) => <p>{`Shows ${analysisId}`}</p>
}))
const services = () => seen.services as AppServices

/** A record of an old source. Nothing in it names its work. */
const itemOf = (name: string): DashboardItem => ({
  id: `folo:64:${name}`,
  source: 'folo:64' as DashboardItem['source'],
  kind: 'paper',
  title: `Paper ${name}`,
  summary: 'An abstract',
  url: 'https://huggingface.co/papers/2612.24109',
  publishedAt: '2026-12-18T00:00:00.000Z',
  score: 1,
  triageState: 'new',
  reasons: []
})
const targetOf = (name: string): LocalResearchTarget => ({
  kind: 'analysis',
  analysisId: `analysis-${name}`
})
const recordOf = (name: string): LocalResearchRecord => ({
  kind: 'analysis',
  item: itemOf(name),
  state: {
    artifact: { id: `analysis-${name}`, itemId: itemOf(name).id },
    freshness: 'current'
  } as unknown as AnalysisArtifactState
})

const [A, B] = [arxivKey('2612.00001'), arxivKey('2612.00002')]

it('R2-09: each record keeps its own target and key, whatever order the answers have', async () => {
  const reader = new FakeReader()
  reader.library.put(A, { marks: { saved: true } })
  reader.library.put(B, { marks: { queued: true } })
  const read = new FakeMethod<LocalResearchTarget, LocalResearchRecord | null>(null)
  renderApp(reader, {
    getLocalResearch: (target) =>
      target.kind === 'analysis'
        ? read.invoke(target)
        : Promise.resolve(
            target.kind === 'saved'
              ? { kind: 'saved', item: itemOf(target.itemId.slice('folo:64:'.length)) }
              : null
          )
  })
  await act(flush)
  const page = document.createElement('button')
  document.body.append(page)
  page.focus()

  const { shell } = services()
  const ids = new Set<number>()
  const open = async (name: string, key?: WorkKey) => {
    act(() => services().navigate.openRecord(targetOf(name), key))
    await act(flush)
    const { record } = shell.getSnapshot()
    ids.add(record!.id)
    expect(record!.target).toEqual(targetOf(name))
    expect(record!.workKey).toBe(key)
    return read.calls.length - 1
  }
  /** The marks that are on screen now. */
  const marks = () =>
    [listCopy.save, listCopy.unsave, libraryCopy.unknownMarks.saved].filter(
      (name) => screen.queryByRole('button', { name }) !== null
    )
  const answer = async (index: number, name: string) => {
    await act(async () => {
      read.calls[index]!.reply(recordOf(name))
      await flush()
    })
  }

  const first = await open('a', A)
  const second = await open('b', B)
  const third = await open('none')
  // The newest one answers first; the earlier ones are not on screen any more.
  await answer(third, 'none')
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(recordCopy.sourceUncertain)
  expect(marks()).toEqual([])
  await answer(second, 'b')
  await answer(first, 'a')
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(recordCopy.sourceUncertain)
  expect(marks()).toEqual([])

  act(() => services().navigate.goBack())
  await act(flush)
  expect(shell.getSnapshot().record).toBeNull()
  // The way back leads to the place from which the first of them was opened.
  expect(page).toHaveFocus()

  const again = await open('a', A)
  await answer(again, 'a')
  expect(screen.getByText('Shows analysis-a')).toBeVisible()
  expect(marks()).toEqual([listCopy.unsave])
  expect(ids.size).toBe(4)
  await act(async () => {
    screen
      .getByRole('heading', { level: 1 })
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    await flush()
  })
  expect(shell.getSnapshot().record).toBeNull()
  expect(page).toHaveFocus()
  expect(read.calls.map(({ args }) => args)).toEqual(['a', 'b', 'none', 'a'].map(targetOf))
  // Opening an analysis marks nothing as read.
  expect(reader.library.changes()).toEqual([])
  page.remove()
})
