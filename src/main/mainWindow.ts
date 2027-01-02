import type { EventEmitter } from 'node:events'

/**
 * The one main window. A second start and the Dock icon use the same function, and nobody ever finds
 * a window that did not load. Contract: M5_CONTRACT.md, section 7.
 */
interface Showable {
  isDestroyed(): boolean
  destroy(): void
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
}
export interface MainWindow<W> {
  /** The first window of the start. Its failure is the failure of the start. */
  create(): Promise<W>
  /** At the end there is one visible main window, or the user knows how to try again. */
  show(): void
}

export function createMainWindow<W extends Showable>(options: {
  /** The open window of the application. */
  readonly find: () => W | undefined
  /** Ends when the window has its complete page. */
  readonly create: () => Promise<W>
  /** True only after the user can no longer stay: a question that is still open is no quit. */
  readonly isQuitting: () => boolean
  /** The window could not be made again. The application goes on. */
  readonly onFailure: (error: unknown) => void
}): MainWindow<W> {
  let isCreating = false
  /** Somebody asked for the window while it was not complete. */
  let isWanted = false
  const bringToFront = (window: W): void => {
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }
  const create = async (): Promise<W> => {
    isCreating = true
    try {
      const window = await options.create()
      // The quit closes this window, whether its page is complete or not.
      if (window.isDestroyed() || options.isQuitting()) return window
      if (isWanted) bringToFront(window)
      return window
    } catch (error) {
      // There was no main window before, so this one is not complete.
      options.find()?.destroy()
      throw error
    } finally {
      isCreating = false
      isWanted = false
    }
  }
  return {
    create,
    show: () => {
      if (isCreating) {
        isWanted = true
        return
      }
      if (options.isQuitting()) return
      const window = options.find()
      if (window) bringToFront(window)
      // A new window shows itself when it is ready.
      else
        void create().catch((error: unknown) => {
          if (!options.isQuitting()) options.onFailure(error)
        })
    }
  }
}

/**
 * Waits for one step of a new window. False when the window is gone: the user closed it meanwhile,
 * and this also ends the step with an error, which is no failure then.
 */
export async function staysOpen(
  window: Pick<Showable, 'isDestroyed'>,
  step: Promise<unknown>
): Promise<boolean> {
  try {
    await step
  } catch (error) {
    if (!window.isDestroyed()) throw error
  }
  return !window.isDestroyed()
}

/** The code of Chromium for a load that ended because of another load or a stop. */
const ABORTED = -3
export const isAborted = (error: unknown): boolean => {
  const { errno, code } = (error ?? {}) as { errno?: unknown; code?: unknown }
  return errno === ABORTED || code === 'ERR_ABORTED'
}
/** The code that Electron 45 gives a load when the user closes its window. Also a real failure. */
const FAILED = -2
/** Only these codes can come from a close. Any other one is a real failure at once. */
export const canBeClose = (error: unknown): boolean =>
  isAborted(error) || (error as { errno?: unknown } | null)?.errno === FAILED
/** Only for the stop before the second load, in milliseconds. A load itself has no limit. */
const STOP_LIMIT = 5_000

/**
 * Waits for the page of a new window. After ERR_ABORTED the application loads the page once again
 * itself, and only this second load counts: the events of the page cannot tell which of two loads
 * they belong to. Chosen by the user on 2026-12-31. False when the user closed the window or quit
 * meanwhile, whatever the load did. A load that never ends then ends with the window: Electron gives
 * it the code of a real failure (-2) and says so before it says that the window is closed. Only the
 * page itself is gone by then.
 */
export async function loadsPage(
  window: Pick<Showable, 'isDestroyed'> &
    EventEmitter & {
      readonly webContents: { stop(): void; isLoading(): boolean; isDestroyed(): boolean }
    },
  load: () => Promise<unknown>,
  isQuitting: () => boolean
): Promise<boolean> {
  let isClosed = false
  let close = (): void => undefined
  const closed = new Promise<void>((done) => {
    close = () => {
      isClosed = true
      done()
    }
  })
  window.on('closed', close)
  // The window does not give it any more after it closed.
  const page = window.webContents
  const loadOnce = async (): Promise<void> => {
    try {
      await load()
    } catch (error) {
      // No limit: nothing in the application ends only the page of a window, so the window closes.
      if (canBeClose(error) && page.isDestroyed() && !window.isDestroyed()) await closed
      throw error
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const loadAgain = async (error: unknown): Promise<unknown> => {
    if (!isAborted(error)) throw error
    const isOver = () => isClosed || window.isDestroyed() || isQuitting()
    // Electron can still be inside the event that ended the first load.
    await new Promise((done) => setImmediate(done))
    if (isOver()) throw error
    // The end of another load comes late, and Electron would give it to a load that runs then.
    window.webContents.stop()
    const limit = performance.now() + STOP_LIMIT
    while (!isOver()) {
      const isLoading = window.webContents.isLoading()
      const left = limit - performance.now()
      // Also when it stopped, but nothing could look in time.
      if (left <= 0) throw new Error('The page did not stop within 5 seconds')
      if (!isLoading) return loadOnce()
      await new Promise((done) => (timer = setTimeout(done, Math.min(left, 10))))
    }
    throw error
  }
  try {
    // The race also takes an answer that comes after the window closed.
    const isOpen = await staysOpen(window, Promise.race([closed, loadOnce().catch(loadAgain)]))
    return isOpen && !isClosed && !isQuitting()
  } catch (error) {
    if (isQuitting()) return false
    throw error
  } finally {
    clearTimeout(timer)
    window.removeListener('closed', close)
  }
}
