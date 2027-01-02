import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import type { TheRSSApi } from '../../../../shared/api'
import type { WorkKey } from '../../../../shared/library'
import { textOf } from '../copy/language'
import { fakeUnified } from './unified.testSupport'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { createServices, ServicesContext, type AppServices } from './services'

/** What an application without any search, saved item, analysis, runner or wiki answers. */
const empty: Partial<TheRSSApi> = {
  unified: fakeUnified().api,
  onAppCommand: () => () => undefined,
  onDiscoverProgress: () => () => undefined,
  getLocalResearch: () => Promise.resolve(null),
  getLatestDiscover: () => Promise.resolve(null),
  getRecentDiscover: () => Promise.resolve([]),
  getDiscoverSourcePreference: () =>
    Promise.resolve({
      sources: ['arxiv', 'github'],
      unavailable: [],
      origin: 'all-sources',
      updatedAt: '2026-12-27T00:00:00.000Z'
    }),
  getModelProvider: () => Promise.resolve(null),
  getLocalAgentStatuses: () => Promise.resolve([]),
  getLatestAnalysis: () => Promise.resolve(null),
  getAnalysisArtifact: () => Promise.resolve(null),
  findLocalPaper: () => Promise.resolve({ status: 'none' }),
  getLlmWikiStatuses: () =>
    Promise.resolve({ checkedAt: '2026-12-27T00:00:00.000Z', statuses: {} }),
  getLatestLlmWikiPromotion: () => Promise.resolve(null),
  getLatestLlmWikiInboxCapture: () => Promise.resolve(null)
}

/**
 * The synthetic reader together with empty answers and the answers of a test. Every other interface
 * throws, so that a page cannot use one unnoticed.
 */
export function fakeApi(reader = new FakeReader(), answers: Partial<TheRSSApi> = {}): TheRSSApi {
  const known: Partial<TheRSSApi> = { ...empty, ...answers }
  return new Proxy(reader.api, {
    get: (target, name) =>
      name in known ? known[name as keyof TheRSSApi] : (Reflect.get(target, name) as unknown)
  })
}

/** What the star of a search result does. The write uses the search, so the item can be new. */
export async function pressStar(
  { library }: AppServices,
  target: { readonly itemId: string; readonly workKey: WorkKey; readonly sessionId?: string },
  value = true
): Promise<void> {
  const { itemId, workKey: key, sessionId = 'session' } = target
  library.request([key])
  await flush()
  library.setMark(
    { key, origin: { kind: 'session', sessionId, itemId }, label: itemId },
    'saved',
    value,
    'user'
  )
  await flush()
}

/** Renders one component with the services of the application, but without its frame. */
export function renderWithServices(element: ReactElement, api = fakeApi()) {
  const services: AppServices = createServices(api)
  const wrap = (children: ReactElement) => (
    <ServicesContext value={services}>{children}</ServicesContext>
  )
  const view = render(wrap(element))
  return { ...view, services, rerender: (next: ReactElement) => view.rerender(wrap(next)) }
}

/** The words of the message on screen, in the language of now. */
export const messageTextOf = ({ shell }: Pick<AppServices, 'shell'>): string | undefined => {
  const { message } = shell.getSnapshot()
  return message ? textOf(message.text) : undefined
}
