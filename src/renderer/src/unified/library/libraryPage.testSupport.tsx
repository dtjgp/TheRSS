import { act, screen, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import type { WorkMark } from '../../../../shared/library'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { TAB_NAMES, workListCopy } from '../copy/library'
import { PAGE_NAMES, readerCopy } from '../copy/common'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

/** The library page in the whole application, with a synthetic library of its own for each test. */
export let reader: FakeReader
export function newReader(): void {
  reader = new FakeReader()
}

export const id = (index: number) => `2612.${String(index).padStart(5, '0')}`
export const keyOf = (index: number) => arxivKey(id(index))
type Marks = Partial<Record<WorkMark, boolean>>
export const put = (index: number, marks: Marks = { queued: true }) =>
  reader.library.put(keyOf(index), {
    marks,
    entry: { title: { text: `Work ${index}`, from: 'item' } }
  })
export const fill = (count: number, marks?: Marks) => {
  for (let index = 1; index <= count; index += 1) put(index, marks)
}
/** Adds works before all the others, as works that were marked later are. */
export function putFirst(from: number, to: number, marks?: Marks): void {
  const { library } = reader
  const earlier = library.works
  library.works = new Map()
  for (let index = from; index <= to; index += 1) put(index, marks)
  library.works = new Map([...library.works, ...earlier])
}

export const settle = () => act(flush)
export async function show(
  tab?: keyof typeof TAB_NAMES,
  answers?: Parameters<typeof renderApp>[1]
) {
  const view = renderApp(reader, answers)
  await settle()
  await view.user.click(screen.getByRole('button', { name: PAGE_NAMES.library }))
  await settle()
  if (tab) await choose(view.user, tab)
  return view
}
export async function choose(user: UserEvent, tab: keyof typeof TAB_NAMES) {
  await user.click(screen.getByRole('tab', { name: TAB_NAMES[tab] }))
  await settle()
}

export const region = () => screen.getByRole('region', { name: workListCopy.list })
export const button = (name: string | RegExp) => within(region()).getByRole('button', { name })
export const title = (index: number) => button(new RegExp(`^Work ${index}(，|$)`, 'u'))
export const rows = () => within(region()).queryAllByRole('listitem')
export const inRow = (index: number, name: string) =>
  within(title(index).closest('li')!).getByRole('button', { name })
export const pane = () => screen.queryByRole('region', { name: readerCopy.paperRegion })
export const inPane = (name: string) => within(pane()!).getByRole('button', { name })
export const lists = () => reader.library.list.calls.map(({ args }) => args)
/** The end of the list: the numbers and the button for the next page. */
export const end = () => region().querySelector('.tr-list-end')?.textContent ?? ''
/** The works on screen. It is much faster than a query by role in a long list. */
export const shownKeys = () =>
  [...region().querySelectorAll<HTMLElement>('[data-work]')].map((row) => row.dataset.work)
/** The work whose row is marked as open. */
export const current = () =>
  region().querySelector<HTMLElement>('[data-work][aria-current="true"]')?.dataset.work
export const rowOf = (index: number) =>
  region().querySelector<HTMLElement>(`[data-work="${keyOf(index)}"]`)!
