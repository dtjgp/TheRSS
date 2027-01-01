import { act, render, screen } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { vi } from 'vitest'
import type { DiscoverSnapshot } from '../../../../shared/discover'
import { ServicesContext, type AppServices } from '../app/services'
import { SurfaceContext } from '../app/surface'
import { flush } from '../today/fakeReader.testSupport'
import { FakeDiscover, repositoryItem, resultItem, snapshotOf } from './discover.testSupport'
import { DiscoverPage } from './DiscoverPage'

/** The page on the simulated main process. `resetPage` belongs into `beforeEach`. */

export const FIRST = snapshotOf(
  'one',
  'first question',
  [resultItem('2612.00001'), repositoryItem('tool'), resultItem('2612.00003')],
  { arxiv: 'healthy', github: 'healthy' }
)

export let fake: FakeDiscover
export let services: AppServices
export let user: UserEvent

export function resetPage(): void {
  fake = new FakeDiscover()
  user = userEvent.setup()
  Element.prototype.scrollIntoView = vi.fn()
}

/** The page in front, or kept in the background. */
export const page = (active: boolean) => (
  <ServicesContext value={services}>
    <SurfaceContext value={{ id: 'discover', active }}>
      <DiscoverPage active={active} />
    </SurfaceContext>
  </ServicesContext>
)

export const settle = () =>
  act(async () => {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0)
    else await flush()
  })

/** Time stands still until `pass`. Testing Library knows only the clock of Jest. */
export function stopClock(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const advanceTimersByTime = (time: number) => void vi.advanceTimersByTime(time)
  vi.stubGlobal('jest', { advanceTimersByTime })
  user = userEvent.setup({ advanceTimers: advanceTimersByTime })
}
export const pass = (time: number) => act(() => vi.advanceTimersByTimeAsync(time))
export function releaseClock(): void {
  vi.useRealTimers()
  vi.unstubAllGlobals()
}

/** Shows the page after `latest` was stored. */
export async function show(latest: DiscoverSnapshot | null = FIRST) {
  if (latest) fake.latest.auto = () => latest
  services = fake.services()
  const view = render(page(true))
  await settle()
  return view
}

export const question = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: '研究问题' })
export const button = (name: string | RegExp) => screen.getByRole('button', { name })
export const text = (value: string | RegExp) => screen.queryByText(value)
export const rows = () =>
  [...document.querySelectorAll<HTMLElement>('[data-result]')].map(
    (row) => row.dataset.result ?? ''
  )
/** Every notice of the page as the user reads it, with the names of its actions. */
export const notices = () =>
  [...document.querySelectorAll('.tr-notice')].map((notice) => notice.textContent)

export async function ask(value: string) {
  await user.clear(question())
  await user.type(question(), value)
  await user.keyboard('{Enter}')
}
