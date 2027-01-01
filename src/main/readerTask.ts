import { requireWanted, type StillWanted } from '../core/stillWanted'
import type { ReaderServiceOptions } from './readerService'

/**
 * The options for one call of the reader. After its window was left, the call meets an error at its
 * next use of the database, wherever it waited. The old interfaces get the same options back.
 */
export function optionsForTask(
  options: ReaderServiceOptions,
  stillWanted: StillWanted | undefined
): ReaderServiceOptions {
  if (!stillWanted) return options
  const { repository } = options
  const whileWanted =
    <Args extends unknown[], Result>(use: (...args: Args) => Result) =>
    (...args: Args): Result => {
      requireWanted(stillWanted)
      return use(...args)
    }
  return {
    ...options,
    repository: {
      getReaderSettings: whileWanted(() => repository.getReaderSettings()),
      saveReaderSettings: whileWanted((settings) => repository.saveReaderSettings(settings)),
      getReaderState: whileWanted((scope) => repository.getReaderState(scope)),
      updateReaderState: whileWanted((...args) => repository.updateReaderState(...args)),
      getLlmWikiVaultPath: whileWanted(() => repository.getLlmWikiVaultPath())
    }
  }
}
