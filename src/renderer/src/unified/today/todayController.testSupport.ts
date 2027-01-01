import type { WorkMark } from '../../../../shared/library'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { FakeReader, flush } from './fakeReader.testSupport'
import type { TodayController, TodaySnapshot } from './types'
import { createTodayController } from './todayController'

export interface Session {
  readonly reader: FakeReader
  readonly today: TodayController
  readonly now: () => TodaySnapshot
}

/** The part of a page that a controller needs: the tab “reading” in front, with the open paper. */
export function withReadingTab(today: TodayController): TodayController {
  let shown: string | null = null
  today.subscribe(() => {
    const { view, paper } = today.getSnapshot()
    const next = view.phase === 'edition' && paper.phase === 'open' ? paper.paper.arxivId : null
    if (next === shown) return
    shown = next
    today.setReading(next)
  })
  return today
}

/** Starts a controller and answers the first configuration, edition and library requests. */
export async function startToday(prepare?: (reader: FakeReader) => void): Promise<Session> {
  const reader = new FakeReader()
  prepare?.(reader)
  const today = withReadingTab(createTodayController(reader.deps))
  today.start()
  await flush()
  return { reader, today, now: today.getSnapshot }
}

/** Opens a paper and waits until its reply and the automatic read mark are done. */
export async function openPaper({ today }: Session, arxivId: string): Promise<void> {
  today.openPaper(arxivId)
  await flush()
}

/** What a row or the toolbar does when the user presses a mark. */
export function markPaper(
  { reader }: Pick<Session, 'reader'>,
  arxivId: string,
  mark: WorkMark,
  value: boolean
): void {
  const work = { key: arxivKey(arxivId), origin: { kind: 'work' }, label: arxivId } as const
  reader.deps.library.setMark(work, mark, value, 'user')
}
