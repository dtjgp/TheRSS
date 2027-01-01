import type { TheRSSApi } from '../../../../shared/api'
import type { ReaderSettings } from '../../../../shared/readerState'
import type {
  ReaderConfigSnapshot,
  ReaderReportEnvelope,
  ReaderReportRequest
} from '../../../../shared/readerWorkspace'
import type { LlmWikiFolderChoice } from '../../../../shared/llmWikiSettings'
import type { WorkMark } from '../../../../shared/library'
import { arxivKey, FakeLibrary } from '../app/fakeLibrary.testSupport'
import { createLibraryStore, type SharedLibraryStore } from '../app/library'
import { createReaderSource } from '../app/readerSource'
import { SourceEpoch } from '../app/sourceEpoch'
import { createMessenger } from '../app/messages'
import { createUndoSlot } from '../app/undo'
import { FakeMethod } from './fakeMethod.testSupport'
import type { TodayApi, TodayControllerDeps } from './types'
import { config, edition, report } from './today.testSupport'

export { FakeMethod, flush, refuse } from './fakeMethod.testSupport'

/** A synthetic main process with the reports and one library in memory. */
export class FakeReader {
  readonly library = new FakeLibrary()
  readonly config = new FakeMethod<void, ReaderConfigSnapshot>(() => config())
  readonly save = new FakeMethod<ReaderSettings, ReaderConfigSnapshot>((settings) =>
    config({ settings })
  )
  readonly choose = new FakeMethod<void, LlmWikiFolderChoice>(() => ({
    canceled: true,
    path: null
  }))
  readonly confirm = new FakeMethod<string, ReaderConfigSnapshot>(() =>
    config({ rootConfirmationAccepted: true })
  )
  readonly report = new FakeMethod<ReaderReportRequest, ReaderReportEnvelope>(({ date, kind }) =>
    report(edition({ kind, ...(date ? { date } : {}) }))
  )
  readonly store = new SourceEpoch()

  /** Every other member rejects, so the new page cannot call another interface unnoticed. */
  readonly api = new Proxy(
    {
      getReaderConfig: () => this.config.invoke(),
      saveReaderSettings: this.save.invoke,
      chooseReaderFolder: () => this.choose.invoke(),
      confirmReaderRoot: this.confirm.invoke,
      readReaderReport: this.report.invoke,
      library: this.library.api
    } satisfies TodayApi & Pick<TheRSSApi, 'library'>,
    {
      get(target, name) {
        if (name in target) return target[name as keyof typeof target]
        throw new Error(`Unexpected interface: ${String(name)}`)
      }
    }
  ) as unknown as TheRSSApi

  readonly source = createReaderSource({ api: this.api, store: this.store })
  readonly deps: TodayControllerDeps & { readonly library: SharedLibraryStore } = {
    kind: 'daily',
    api: this.api,
    source: this.source,
    library: createLibraryStore({
      api: this.library.api,
      undo: createUndoSlot(),
      ...createMessenger(() => undefined)
    })
  }

  /** The stored marks of these papers, by their identifier. */
  mark(marks: Readonly<Record<string, Partial<Record<WorkMark, boolean>>>>): void {
    for (const [arxivId, value] of Object.entries(marks))
      this.library.put(arxivKey(arxivId), { marks: value })
  }

  /** The requested marks in their order, by the identifier of the paper. */
  readonly changes = () =>
    this.library
      .changes()
      .flatMap((change) =>
        change.kind === 'mark'
          ? [{ arxivId: change.key.replace(/^arxiv:/u, ''), [change.mark]: change.value }]
          : []
      )

  readonly marks = (arxivId: string) => this.library.marks(arxivKey(arxivId))
}
