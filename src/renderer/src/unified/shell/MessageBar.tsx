import { useState } from 'react'
import { canTakeFocus, focusPageTitle } from '../app/focus'
import { useAppServices, useObservable } from '../app/services'
import { Snackbar } from '../components/Snackbar'
import { detailCopy } from '../copy/detail'
import { messageCopy, shellCopy } from '../copy/common'
import { textOf } from '../copy/language'

/**
 * The button goes away with its press, so its focus goes to the title of the page. The undo can
 * change that page. A focus that the user has moved stays.
 */
function takeBack(run: () => Promise<unknown>): void {
  const button = document.activeElement
  if (button?.closest('.tr-snackbar')) focusPageTitle()
  const title = document.activeElement
  void run().finally(() => {
    if (title !== button && !title?.isConnected && !canTakeFocus(document.activeElement))
      focusPageTitle()
  })
}

/**
 * Reads each new text aloud once, in the language of its arrival. The region is always there, and
 * only another `id` changes it; null is no text. So a change of the language says nothing again.
 */
function Voice({ id, text }: { readonly id: string | number | null; readonly text: string }) {
  const [said, setSaid] = useState({ id, text })
  if (said.id !== id) setSaid({ id, text })
  return (
    <div className="tr-hidden" aria-live="polite" aria-atomic="true">
      {said.id !== null && <p key={said.id}>{said.text}</p>}
    </div>
  )
}

/**
 * The one message of the application. “Undo” is there only while its action still exists. An open
 * dialog blocks the button; the text stays outside `inert`, so that it is still read aloud.
 */
export function MessageBar() {
  const { shell, source, undo, failedReadings } = useAppServices()
  const { isOn: isPaused, isLong } = useObservable(failedReadings.pause)
  const { message, dialog } = useObservable(shell)
  useObservable(undo)
  // Another source ends the undo of a report paper.
  useObservable(source)
  const canUndo = message?.undo != null && undo.isCurrent(message.undo)
  const action =
    message?.action === 'undo'
      ? canUndo
        ? { label: messageCopy.undo, run: () => takeBack(() => undo.run(message.undo!)) }
        : null
      : message?.action
        ? {
            label: textOf(message.action.label),
            run: () => {
              const { run } = message.action as { readonly run: () => void }
              shell.closeMessage()
              run()
            }
          }
        : null
  const paused = detailCopy.update.paused
  const text = message ? textOf(message.text) : ''
  return (
    <div className="tr-messages">
      {/* What is seen changes with the language, so it is not live. The voices below read it. */}
      {/* It takes no place of a message, whose undo can still be wanted afterwards. */}
      <div role="status" aria-live="off">
        {isLong && <p className="tr-pause">{paused}</p>}
      </div>
      <div role="status" aria-live="off">
        {message && (
          <Snackbar
            key={message.id}
            text={text}
            action={action}
            blocked={dialog !== null}
            paused={isPaused && message.action === 'undo' && canUndo}
            onClose={shell.closeMessage}
          />
        )}
      </div>
      <Voice id={isLong ? 'pause' : null} text={paused} />
      <Voice id={message?.id ?? null} text={`${text} ${action?.label ?? shellCopy.closeMessage}`} />
    </div>
  )
}
