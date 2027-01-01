import { Published, type Observable } from '../../app/observable'
import type { Messenger } from '../../app/messages'
import type { LiveText } from '../../copy/language'
import { itemExternalId, subjectWork, type DetailSubject } from '../subject'

/** Names the object of a line: its work, else its number or its item. Null for an old analysis. */
export function lineKey(subject: DetailSubject): string | null {
  if (subject.kind === 'analysis') return null
  const work = subjectWork(subject)
  if (work) return work.key
  return subject.kind === 'report'
    ? subject.paper.arxivId
    : subject.kind === 'item'
      ? (itemExternalId(subject.item) ?? subject.item.id)
      : subject.key
}

/**
 * The end of an action that must not cover the message of a newer one. It is shown beside the
 * action, in the information line of the open object, until the next action or until it is closed.
 */
export interface ActionLines extends Observable<ReadonlyMap<string, LiveText>> {
  /** The object is open until the returned function is called. */
  readonly show: (key: string) => () => void
  /**
   * False when the object is not open. The text of a newer action stays: `action` is the number of
   * the one that has ended, and an older one can end later.
   */
  readonly put: (key: string, text: LiveText, action: number) => boolean
  /** In the message bar, else beside the action. */
  readonly tell: (key: string | null, text: LiveText, action: number) => void
  /** Ends the text of every action before this one. */
  readonly clear: (key: string, action: number) => void
}

export function createActionLines({ notify }: Pick<Messenger, 'notify'>): ActionLines {
  const published = new Published<ReadonlyMap<string, LiveText>>(new Map())
  const open = new Map<string, number>()
  /** The action whose text is shown. */
  const actions = new Map<string, number>()
  const drop = (key: string) => {
    actions.delete(key)
    const lines = new Map(published.getSnapshot())
    if (lines.delete(key)) published.publish(lines)
  }
  const isOlder = (key: string, action: number) => action < (actions.get(key) ?? 0)
  const put = (key: string, text: LiveText, action: number): boolean => {
    if (!open.has(key)) return false
    if (isOlder(key, action)) return true
    actions.set(key, action)
    published.publish(new Map(published.getSnapshot()).set(key, text))
    return true
  }
  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    clear: (key, action) => {
      if (!isOlder(key, action)) drop(key)
    },
    put,
    tell: (key, text, action) => {
      if (!notify({ text }, action) && key !== null) put(key, text, action)
    },
    show: (key) => {
      open.set(key, (open.get(key) ?? 0) + 1)
      return () => {
        const others = open.get(key)! - 1
        if (others > 0) return void open.set(key, others)
        open.delete(key)
        drop(key)
      }
    }
  }
}
