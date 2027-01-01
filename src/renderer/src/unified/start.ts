import type { TheRSSApi } from '../../../shared/api'
import { createServices, type AppServices } from './app/services'
import { followLeaving } from './commands/followLeaving'
import { followAddress } from './followAddress'

/** After this time the page appears in the language of its address. */
export const ANSWER_LIMIT_MS = 2000

/**
 * Asks for the saved language before `draw` shows the first content. The address can name an older
 * one, after a write whose answer was lost or that had not ended when the window opened. Without an
 * answer the language of the address stays. The page does not ask a second time: it shares
 * `preferences.first()`, also when the answer comes late.
 *
 * The main process can ask before that whether the window may close, and it asks only once. So the
 * page follows it from the beginning and for its whole life: a page that appears after the question
 * is already stopped, and nothing can be written in a window that is about to end.
 */
export async function start(
  api: TheRSSApi,
  draw: (services: AppServices) => void
): Promise<() => void> {
  const stopFollowing = followAddress()
  const services = createServices(api)
  const stopLeaving = api.unified && followLeaving(api.unified, services.unsaved.answer)
  let timer: number | undefined
  await Promise.race([
    services.preferences.first(),
    new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, ANSWER_LIMIT_MS)
    })
  ])
  window.clearTimeout(timer)
  draw(services)
  return () => {
    stopLeaving?.()
    stopFollowing()
  }
}
