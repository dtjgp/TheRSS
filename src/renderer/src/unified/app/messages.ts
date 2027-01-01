import type { LiveText } from '../copy/language'

/** The text of the one message bar. It goes away by itself, so nothing important is only there. */
export interface AppMessage {
  readonly text: LiveText
  /** `undo` is shown only while `UndoSlot` still has the action of this message. */
  readonly action?: 'undo' | { readonly label: LiveText; readonly run: () => void }
}

/**
 * The one message bar and the order of the actions that write to it. An answer can come late, and
 * then it must not cover the message and the undo of something that the user did after it.
 */
export interface Messenger {
  /** The number of an action of the user. Take it at the press, also when its request waits. */
  readonly beginAction: () => number
  /** False when a newer action has a message already. */
  readonly canTell: (action: number) => boolean
  /**
   * Shows a message, also instead of another one. With `action` only when `canTell`; `aside` is the
   * answer to a press that sends nothing, so the action before it can still tell its end. False when
   * it was not shown; the page then says it at the input of the action.
   */
  readonly notify: (message: AppMessage, action?: number | 'aside') => boolean
}

/** `show` gets the messages that may be shown. */
export function createMessenger(show: (message: AppMessage) => void): Messenger {
  let last = 0
  let shown = 0
  const canTell = (action: number) => action >= shown
  return {
    beginAction: () => ++last,
    canTell,
    notify: (message, action = ++last) => {
      if (action !== 'aside') {
        if (!canTell(action)) return false
        shown = action
      }
      show(message)
      return true
    }
  }
}
