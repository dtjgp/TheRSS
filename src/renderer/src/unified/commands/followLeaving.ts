import type { LeaveMessage, UnifiedApi } from '../../../../shared/unifiedSettings'
import { canTakeFocus, focusPageTitle } from '../app/focus'
import type { Unsaved } from '../app/unsaved'

const STEP_MS = 50
/**
 * What starts something. `focusout` and `blur` are here because an inert page loses its focus, and
 * a field that closes then would lose its text. The end of a press goes on as always.
 */
const STOPPED = [
  ...(['keydown', 'beforeinput', 'paste', 'cut', 'drop'] as const),
  ...(['pointerdown', 'mousedown', 'click', 'contextmenu', 'focusout', 'blur'] as const)
]

const stopEvent = (event: Event): void => {
  // Not the window itself, whose focus the system question takes.
  if (!(event.target instanceof Node)) return
  event.preventDefault()
  event.stopImmediatePropagation()
}

/** Stops the editing. The returned function starts it again, with the focus where it was. */
function freeze(): () => void {
  const focused = document.activeElement
  for (const name of STOPPED) window.addEventListener(name, stopEvent, true)
  document.body.toggleAttribute('inert', true)
  return () => {
    document.body.removeAttribute('inert')
    for (const name of STOPPED) window.removeEventListener(name, stopEvent, true)
    if (canTakeFocus(focused)) focused.focus({ preventScroll: true })
    else if (focused && focused !== document.body) focusPageTitle()
  }
}

/**
 * The main process asks before the window closes. The page stops at once and answers, and one more
 * time when the last write has ended. Nothing happens in the page until it may go on.
 */
export function followLeaving(
  { onLeave, answerLeave }: Pick<UnifiedApi, 'onLeave' | 'answerLeave'>,
  answer: Unsaved['answer']
): () => void {
  let resume: (() => void) | null = null
  let timer: ReturnType<typeof setInterval> | undefined
  const goOn = () => {
    clearInterval(timer)
    resume?.()
    resume = null
  }
  const ask = (requestId: string) => {
    clearInterval(timer)
    resume ??= freeze()
    const first = answer()
    answerLeave({ requestId, ...first })
    if (!first.saving) return
    timer = setInterval(() => {
      const next = answer()
      if (next.saving) return
      clearInterval(timer)
      answerLeave({ requestId, ...next })
    }, STEP_MS)
  }
  const release = onLeave(({ kind, requestId }: LeaveMessage) =>
    kind === 'ask' ? ask(requestId) : goOn()
  )
  return () => {
    release()
    goOn()
  }
}
