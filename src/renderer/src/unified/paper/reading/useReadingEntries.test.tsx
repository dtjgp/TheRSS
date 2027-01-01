// @vitest-environment jsdom

import { act, render, screen, within } from '@testing-library/react'
import { useEffect } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { TheRSSApi } from '../../../../../shared/api'
import { fakeApi, renderWithServices } from '../../app/services.testSupport'
import { useObservable, useServices } from '../../app/services'
import type { MenuEntry } from '../../components/Menu'
import { detailCopy } from '../../copy/detail'
import { listCopy, PAGE_NAMES, readerCopy } from '../../copy/common'
import { FakeReader, flush, refuse } from '../../today/fakeReader.testSupport'
import {
  edition,
  FIRST,
  note,
  paper,
  report,
  SECOND,
  settings,
  config
} from '../../today/today.testSupport'
import { renderApp } from '../../unifiedApp.testSupport'
import { reportSubject, type DetailSubject } from '../subject'
import { useReadingEntries } from './useReadingEntries'

const copy = detailCopy.reading

/** Every format has its own papers and note, so that the two cannot be mixed up. */
function formats(): FakeReader {
  const reader = new FakeReader()
  reader.report.auto = ({ kind, date, arxivId, format = 'auto' }) =>
    report(
      edition({
        kind,
        format: format === 'markdown' ? 'markdown' : 'json-v1',
        papers: [
          paper(FIRST, { title: `First in ${format}` }),
          paper(SECOND, { title: `Second in ${format}` })
        ],
        ...(date ? { date } : {}),
        ...(arxivId ? { note: note(arxivId, { body: `Note of ${arxivId} in ${format}` }) } : {})
      })
    )
  return reader
}

const row = (title: string) => screen.findByRole('button', { name: new RegExp(`^${title}`, 'u') })
const title = () => screen.getByRole('region', { name: readerCopy.paperRegion })

async function openFirst(reader = formats(), answers: Partial<TheRSSApi> = {}) {
  const app = renderApp(reader, answers)
  await app.user.click(await row('First in'))
  await screen.findByText(/^Note of/u)
  const more = async () => {
    await app.user.click(within(title()).getByRole('button', { name: readerCopy.more }))
    return screen.getByRole('menu')
  }
  const choose = async (label: string) =>
    app.user.click(within(await more()).getByRole('menuitemradio', { name: label }))
  return { ...app, more, choose }
}

describe('the plain text', () => {
  it('opens in a dialog and is copied as it is shown', async () => {
    const { user, more } = await openFirst()
    const write = vi.spyOn(navigator.clipboard, 'writeText')
    await user.click(within(await more()).getByRole('menuitem', { name: copy.plainText }))
    const dialog = screen.getByRole('dialog', { name: copy.dialog })
    const text = dialog.querySelector('pre')!.textContent
    expect(text).toContain(`Note of ${FIRST} in auto`)
    await user.click(within(dialog).getByRole('button', { name: copy.copy }))
    expect(write).toHaveBeenCalledWith(text)
    expect(await within(dialog).findByText(copy.copied)).toBeVisible()
    write.mockRejectedValueOnce(new Error('denied'))
    await user.click(within(dialog).getByRole('button', { name: copy.copy }))
    expect(await within(dialog).findByText(copy.notCopied)).toBeVisible()
  })
})

describe('the format', () => {
  it('changes the list and the paper of this edition only', async () => {
    const { user, reader, more, choose } = await openFirst()
    expect(
      within(await more()).getByRole('menuitemradio', { name: copy.formats.auto })
    ).toHaveAttribute('aria-checked', 'true')
    await user.keyboard('{Escape}')
    await choose(copy.formats.markdown)
    expect(await screen.findByText(`Note of ${FIRST} in markdown`)).toBeVisible()
    expect(await row('Second in markdown')).toBeVisible()
    expect(
      within(await more()).getByRole('menuitemradio', { name: copy.formats.markdown })
    ).toHaveAttribute('aria-checked', 'true')
    await user.keyboard('{Escape}')
    await choose(copy.formats.auto)
    expect(await screen.findByText(`Note of ${FIRST} in auto`)).toBeVisible()
    await choose(copy.formats.json)
    expect(await screen.findByText(`Note of ${FIRST} in json`)).toBeVisible()
    expect(reader.save.count).toBe(0)
    // Another edition uses the setting again.
    await user.click(
      within(screen.getByRole('group', { name: listCopy.chooseDate })).getAllByRole('button')[0]!
    )
    expect(await row('First in auto')).toBeVisible()
  })

  it('shows the saved setting as the current choice', async () => {
    const reader = formats()
    reader.config.auto = () => config({ settings: settings({ format: 'json' }) })
    const { more } = await openFirst(reader)
    const menu = within(await more())
    const checked = menu.getAllByRole('menuitemradio', { checked: true })
    expect(checked.map((entry) => entry.textContent)).toEqual([copy.formats.json])
  })

  it('drops the late reply of the old format', async () => {
    const { user, reader, choose } = await openFirst()
    const answer = reader.report.auto!
    reader.report.auto = null
    await choose(copy.formats.markdown)
    const old = reader.report.last
    expect(old.args.format).toBe('markdown')
    const [day] = within(screen.getByRole('group', { name: listCopy.chooseDate })).getAllByRole(
      'button'
    )
    await user.click(day!)
    const next = reader.report.last
    expect(next).not.toBe(old)
    await act(async () => {
      next.reply(await answer(next.args))
      await flush()
      old.reply(await answer(old.args))
      await flush()
    })
    expect(await row('First in auto')).toBeVisible()
    expect(screen.queryByText(/in markdown/u)).toBeNull()
  })
})

describe('the entries of a weekly paper', () => {
  let entries: readonly MenuEntry[] = []
  function Entries() {
    const snapshot = useObservable(useServices().weekly)
    const open = snapshot.paper.phase === 'closed' ? null : snapshot.paper.paper
    const subject = open && reportSubject(snapshot, open)
    return subject && <Use subject={subject} />
  }
  function Use({ subject }: { readonly subject: DetailSubject }) {
    const current = useReadingEntries(subject)
    useEffect(() => {
      entries = current
    })
    return null
  }
  const select = (id: string) => act(() => entries.find((entry) => entry.id === id)!.onSelect())

  async function openWeekly(reader = formats()) {
    const { services } = renderWithServices(<Entries />, fakeApi(reader))
    await act(async () => {
      services.weekly.start()
      await flush()
      services.weekly.openPaper(FIRST)
      await flush()
    })
    const setFormat = {
      weekly: vi.spyOn(services.weekly, 'setFormat'),
      today: vi.spyOn(services.today, 'setFormat')
    }
    const text = () => {
      select('plain-text')
      const { container } = render(
        <>{services.shell.getSnapshot().dialog!.render(() => undefined)}</>
      )
      return container.querySelector('pre')!.textContent
    }
    return { setFormat, text }
  }

  it('change the format of the weekly report, and nothing when it is the same one', async () => {
    const { setFormat } = await openWeekly()
    select('format-auto')
    expect(setFormat.weekly).not.toHaveBeenCalled()
    select('format-markdown')
    await act(flush)
    expect(setFormat.weekly.mock.calls).toEqual([['markdown']])
    select('format-markdown')
    expect(setFormat.weekly).toHaveBeenCalledOnce()
    expect(setFormat.today).not.toHaveBeenCalled()
    expect(entries.find(({ checked }) => checked)?.id).toBe('format-markdown')
  })

  it('give the text of the weekly paper, and say when the marks are unknown', async () => {
    const reader = formats()
    reader.library.states.auto = refuse
    const { text } = await openWeekly(reader)
    const shown = text()
    expect(shown).toContain(detailCopy.plainText.edition(true, '2026-12-20'))
    expect(shown).toContain(`Note of ${FIRST} in auto`)
    expect(shown.match(new RegExp(detailCopy.plainText.unknownState, 'gu'))).toHaveLength(2)
  })
})

it('waits until a paper is open when the menu belongs to a row', async () => {
  const reader = formats()
  const { user } = renderApp(reader)
  await user.click(await screen.findByRole('button', { name: PAGE_NAMES.today }))
  const target = await row('Second in')
  await user.pointer({ keys: '[MouseRight]', target })
  const menu = within(screen.getByRole('menu'))
  const entries = [
    menu.getByRole('menuitem', { name: new RegExp(`^${copy.plainText}`, 'u') }),
    ...menu.getAllByRole('menuitemradio')
  ]
  expect(entries).toHaveLength(4)
  for (const entry of entries) {
    expect(entry).toBeDisabled()
    expect(entry).toHaveAccessibleDescription(copy.openFirst)
  }
})
