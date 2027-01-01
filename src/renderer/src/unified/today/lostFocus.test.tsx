// @vitest-environment jsdom

import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { detailCopy } from '../copy/detail'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { listCopy, messageCopy, PAGE_NAMES, readerCopy, TAB_NAMES } from '../copy/common'
import { renderApp } from '../unifiedApp.testSupport'
import { FakeReader, flush, refuse } from './fakeReader.testSupport'
import { edition, paper, report } from './today.testSupport'

/** A control goes away while it has the focus, although the user did not press it. */

const [ONE, TWO] = ['2601.00001', '2601.00002'] as const
const PAGES = ['today', 'weekly'] as const

const list = () => within(screen.getByRole('region', { name: listCopy.region }))
const title = () => list().getByRole('heading', { level: 1 })
const row = (id: string) => list().getByRole('button', { name: new RegExp(`^Paper ${id}`, 'u') })
const item = (id: string) => within(row(id).closest('li')!)
const inReader = () => within(screen.getByRole('region', { name: readerCopy.paperRegion }))
const settled = () => act(flush)
const control = (name: string) => list().getByRole('button', { name })

async function openPage(page: (typeof PAGES)[number]) {
  const synthetic = new FakeReader()
  synthetic.report.auto = ({ kind, date, format }) => {
    const isMarkdown = format === 'markdown'
    const papers = isMarkdown ? [paper(TWO)] : [paper(ONE), paper(TWO)]
    const facts = { kind, papers, ...(date ? { date } : {}) }
    return report(edition(isMarkdown ? { ...facts, format } : facts))
  }
  const app = renderApp(synthetic)
  await settled()
  if (page === 'weekly') {
    await app.user.click(screen.getByRole('button', { name: PAGE_NAMES.weekly }))
    await settled()
  }
  const { library } = synthetic
  const outside = async (write?: () => void) => {
    library.changeOutside(write)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await flush()
    })
  }
  return { ...app, synthetic, library, outside, undo: () => act(() => app.command('undo')) }
}
type App = Awaited<ReturnType<typeof openPage>>

/** Chooses a format with one paper and dismisses that one. */
async function onlyRestoreFormat({ user }: App): Promise<HTMLElement> {
  await user.click(row(ONE))
  await settled()
  await user.click(inReader().getByRole('button', { name: readerCopy.more }))
  await user.click(screen.getByRole('menuitemradio', { name: /Markdown/u }))
  await settled()
  await user.click(item(TWO).getByRole('button', { name: readerCopy.dismiss }))
  await settled()
  return control(listCopy.resetFormat)
}

describe.each(PAGES)('a control with the focus that goes away on the page %s', (page) => {
  it('is “use the setting again”, when undo brings the paper back', async () => {
    const app = await openPage(page)
    const reset = await onlyRestoreFormat(app)
    act(() => reset.focus())
    app.undo()
    await settled()
    expect(row(TWO)).toBeVisible()
    expect(reset).not.toBeInTheDocument()
    expect(title()).toHaveFocus()
  })

  it('is “retry”, when the marks could be read; pressed or not', async () => {
    const { user, library, outside, synthetic } = await openPage(page)
    const answer = library.states.auto!
    library.states.auto = refuse
    await outside(() => synthetic.mark({ [ONE]: { saved: true } }))
    const retry = control(listCopy.retry)
    act(() => retry.focus())
    library.states.auto = answer
    // Another process has written once more, so everything is read again.
    await outside()
    expect(retry).not.toBeInTheDocument()
    expect(title()).toHaveFocus()

    library.states.auto = refuse
    await outside()
    library.states.auto = answer
    await user.click(control(listCopy.retry))
    await settled()
    expect(list().queryByRole('button', { name: listCopy.retry })).toBeNull()
    expect(title()).toHaveFocus()
  })

  it('is “restore”, when another process restored the open paper', async () => {
    const { user, outside, synthetic } = await openPage(page)
    await user.click(row(ONE))
    await settled()
    await outside(() => synthetic.mark({ [ONE]: { dismissed: true } }))
    const restore = control(readerCopy.restore)
    act(() => restore.focus())
    await outside(() => synthetic.mark({ [ONE]: { dismissed: false } }))
    expect(restore).not.toBeInTheDocument()
    expect(row(ONE)).toBeVisible()
    expect(title()).toHaveFocus()
  })

  it('leaves a focus alone that is still there', async () => {
    const app = await openPage(page)
    const reset = await onlyRestoreFormat(app)
    // The control goes, but the user is at another one: on the page, in the frame, or in a message.
    for (const find of [
      () => control(listCopy.fullReport),
      () => screen.getByRole('button', { name: PAGE_NAMES.weekly }),
      () => screen.getByRole('button', { name: messageCopy.undo })
    ]) {
      const place = find()
      act(() => reset.focus())
      act(() => place.focus())
      expect(place).toHaveFocus()
    }
    const report = control(listCopy.fullReport)
    act(() => report.focus())
    app.undo()
    await settled()
    expect(reset).not.toBeInTheDocument()
    expect(report).toHaveFocus()
  })

  it('takes no focus when the user had left the control for an empty place', async () => {
    const app = await openPage(page)
    const reset = await onlyRestoreFormat(app)
    act(() => reset.focus())
    await app.user.click(list().getByText(/，已忽略 1 篇$/u))
    expect(document.body).toHaveFocus()
    app.undo()
    await settled()
    expect(reset).not.toBeInTheDocument()
    expect(document.body).toHaveFocus()
  })

  it('leaves the reader to its own rules, which wait for an answer', async () => {
    const { user, library } = await openPage(page)
    library.putNotes(arxivKey(ONE), ['one', 'two'])
    await user.click(row(ONE))
    await settled()
    await user.click(inReader().getByRole('tab', { name: new RegExp(`^${TAB_NAMES.notes}`, 'u') }))
    await settled()
    await user.click(inReader().getAllByRole('button', { name: detailCopy.notes.remove })[0]!)
    await settled()
    expect(library.texts(arxivKey(ONE))).toEqual(['one'])
    expect(inReader().getByRole('button', { name: detailCopy.notes.edit })).toHaveFocus()
  })

  it('takes no focus from another page', async () => {
    const app = await openPage(page)
    const reset = await onlyRestoreFormat(app)
    act(() => reset.focus())
    await app.user.click(screen.getByRole('button', { name: PAGE_NAMES.discover }))
    await settled()
    const used = document.activeElement
    fireEvent.click(screen.getByRole('button', { name: messageCopy.undo }))
    await settled()
    expect(reset).not.toBeInTheDocument()
    expect(document.activeElement).toBe(used)
  })

  it('takes no focus from an open menu', async () => {
    const { user, outside, library, synthetic } = await openPage(page)
    const answer = library.states.auto!
    library.states.auto = refuse
    await outside(() => synthetic.mark({ [ONE]: { saved: true } }))
    const retry = control(listCopy.retry)
    act(() => retry.focus())
    await user.pointer({ keys: '[MouseRight]', target: row(ONE) })
    const used = document.activeElement
    expect(screen.getByRole('menu')).toContainElement(used as HTMLElement)
    library.states.auto = answer
    await outside()
    expect(retry).not.toBeInTheDocument()
    expect(document.activeElement).toBe(used)
  })
})

it('is “show all” of today, when the filter ends', async () => {
  const { user } = await openPage('today')
  await user.click(list().getByRole('button', { name: /^相邻/u }))
  await user.click(control(listCopy.showAll))
  expect(title()).toHaveFocus()
})

it('is “unread” of today, when the marks cannot be read again and the filter ends', async () => {
  const { user, library, outside, synthetic } = await openPage('today')
  library.states.auto = refuse
  const unread = list().getByRole('button', { name: /^未读/u })
  await user.click(unread)
  expect(unread).toHaveFocus()
  await outside(() => synthetic.mark({ [ONE]: { saved: true } }))
  // It is still there, but a browser takes the focus from it with the next frame.
  expect(unread).toBeDisabled()
  expect(title()).toHaveFocus()
})

it('is not “unread” of today, when the user had left it for an empty place', async () => {
  const { user, library, outside, synthetic } = await openPage('today')
  const answer = library.states.auto!
  const unread = list().getByRole('button', { name: /^未读/u })
  const facts = list().getByText(/扫描/u)
  await user.click(unread)
  await user.click(facts)
  expect(document.body).toHaveFocus()
  library.states.auto = refuse
  await outside(() => synthetic.mark({ [ONE]: { saved: true } }))
  expect(unread).toBeDisabled()
  expect(document.body).toHaveFocus()

  // The next control that the user takes counts again.
  library.states.auto = answer
  await user.click(control(listCopy.retry))
  await settled()
  await user.click(unread)
  library.states.auto = refuse
  await outside()
  expect(unread).toBeDisabled()
  expect(title()).toHaveFocus()
})
