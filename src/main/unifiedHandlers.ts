import { UNIFIED_CHANNELS } from '../shared/ipc'
import type { ModelProviderInput } from '../shared/models'
import {
  FAILED,
  NOT_SAVED,
  UNKNOWN,
  leaveAnswerSchema,
  statisticsQuerySchema,
  uiPreferenceChangeSchema,
  unifiedReplySchemas,
  wikiPathArgumentSchema,
  type LeaveAnswer,
  type UiEnvironment,
  type UnifiedApi,
  type UnifiedCall
} from '../shared/unifiedSettings'
import type { ProviderHandlers } from './providerHandler'
import type { ReaderWiring } from './readerWiring'

type Listener<E> = (event: E, ...args: unknown[]) => unknown

/** The parts of `ipcMain` that are used here. */
export interface UnifiedIpc<E> {
  handle(channel: string, listener: Listener<E>): void
  on(channel: string, listener: Listener<E>): unknown
}

export interface UnifiedHandlerOptions<E, W> {
  /** The window whose main frame sent this event, or null for every other sender. */
  windowOf(event: E): W | null
  /** False after the window was left. Then a new request does nothing. */
  isOpen(window: W): boolean
  /** Answers after every preference that was accepted before has its place on the disk. */
  environment(): Promise<UiEnvironment>
  readonly savePreference: UnifiedApi['savePreference']
  readonly getStatistics: UnifiedApi['getStatistics']
  provider(window: W): ProviderHandlers
  readonly wiki: Pick<ReaderWiring['wikiSettings'], 'state' | 'select'>
  answerLeave(window: W, answer: LeaveAnswer): void
}

/** An error text can contain what the user typed, and Electron prints the error of a handler. */
const REFUSED = 'The request was refused'

/**
 * The channels of `TheRSSApi.unified`. No error leaves this file: a failed read is `failed`, a
 * request that was not accepted is `not-saved`, and a write that broke off is `unknown`.
 */
export function registerUnifiedHandlers<E, W>(
  ipc: UnifiedIpc<E>,
  options: UnifiedHandlerOptions<E, W>
): void {
  /**
   * `run` gets the arguments unchecked. Null means that they are wrong. `broken` is the answer when
   * `run` threw or answered something that the page must not get.
   */
  const handle = <K extends Exclude<UnifiedCall, 'getEnvironment'>>(
    method: K,
    answers: { readonly refused: unknown; readonly broken: unknown },
    run: (window: W, args: readonly unknown[]) => ReturnType<UnifiedApi[K]> | null
  ): void => {
    ipc.handle(UNIFIED_CHANNELS[method], async (event, ...args) => {
      try {
        const window = options.windowOf(event)
        if (!window || !options.isOpen(window)) return answers.refused
        const reply = run(window, args)
        if (reply === null) return answers.refused
        const checked = unifiedReplySchemas[method].safeParse(await reply)
        return checked.success ? checked.data : answers.broken
      } catch {
        return answers.broken
      }
    })
  }
  const read = { refused: FAILED, broken: FAILED }
  const write = { refused: NOT_SAVED, broken: UNKNOWN }

  ipc.handle(UNIFIED_CHANNELS.getEnvironment, async (event, ...args) => {
    // First, so that a wrong request neither waits nor reads anything.
    if (!options.windowOf(event) || args.length > 0) throw new Error(REFUSED)
    const reply = await options.environment().then(
      (environment) => unifiedReplySchemas.getEnvironment.safeParse(environment),
      () => null
    )
    if (!reply?.success) throw new Error(REFUSED)
    return reply.data
  })
  handle('savePreference', write, (_, args) => {
    const change = uiPreferenceChangeSchema.safeParse(args[0])
    return change.success && args.length === 1 ? options.savePreference(change.data) : null
  })
  handle('getStatistics', read, (_, args) => {
    const query = statisticsQuerySchema.safeParse(args[0])
    return query.success && args.length === 1 ? options.getStatistics(query.data) : null
  })
  // The input goes on unchecked, because only the handler may say what is wrong with it.
  handle('saveProvider', write, (window, args) =>
    args.length === 1 ? options.provider(window).saveProvider(args[0] as ModelProviderInput) : null
  )
  handle('testProvider', read, (window, args) =>
    args.length === 0 ? options.provider(window).testProvider() : null
  )
  handle('clearProviderKey', write, (window, args) =>
    args.length === 0 ? options.provider(window).clearProviderKey() : null
  )
  handle('getWiki', read, (_, args) => (args.length === 0 ? options.wiki.state() : null))
  handle('saveWikiPath', write, (_, args) => {
    const path = wikiPathArgumentSchema.safeParse(args[0])
    return path.success && args.length === 1 ? options.wiki.select(path.data) : null
  })
  ipc.on(UNIFIED_CHANNELS.answerLeave, (event, candidate) => {
    const window = options.windowOf(event)
    const answer = leaveAnswerSchema.safeParse(candidate)
    if (window && answer.success) options.answerLeave(window, answer.data)
  })
}
