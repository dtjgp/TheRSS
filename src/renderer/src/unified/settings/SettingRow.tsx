import type { ReactNode } from 'react'
import { isBlocked, type SettingGroup } from '../app/settingWrites'
import { useObservable, useServices } from '../app/services'
import { LinkButton } from '../components/controls'
import { textOf } from '../copy/language'
import { settingStateCopy as copy } from '../copy/settings'

/**
 * What the last change of this item came to. `item` is the name that was given to
 * `settingWrites.run`. A form says that it was saved; a switch shows it by itself. While the whole
 * group is off, one place on each page also speaks for the items that the page does not show.
 */
export function SettingStatus({
  group,
  item,
  absent = [],
  showsSaved = false
}: {
  readonly group: SettingGroup
  readonly item?: string
  readonly absent?: 'others' | readonly string[]
  readonly showsSaved?: boolean
}) {
  const { settingWrites } = useServices()
  const state = useObservable(settingWrites).get(group)
  const isAbsent = (name: string) => absent === 'others' || absent.includes(name)
  const isMine =
    state !== undefined &&
    state.item !== null &&
    (state.item === item || (isBlocked(state) && isAbsent(state.item)))
  const phase = isMine ? state.phase : 'idle'
  const isProblem = phase === 'refused' || phase === 'not-saved' || phase === 'unread'
  return (
    // It is always there, so that a screen reader hears every new text.
    <div className="tr-setting-status" role="status" data-problem={isProblem ? '' : undefined}>
      {isMine && state.phase === 'saving' && (state.isLong ? copy.waiting : copy.saving)}
      {isMine && state.phase === 'refused' && textOf(state.text)}
      {phase === 'saved' && showsSaved && copy.saved}
      {phase === 'not-saved' && copy.notSaved}
      {phase === 'rereading' && copy.rereading}
      {phase === 'unknown' && copy.unknown}
      {phase === 'unread' && (
        <>
          {copy.unread}{' '}
          <LinkButton onClick={() => void settingWrites.reread(group)}>{copy.reread}</LinkButton>
        </>
      )}
    </div>
  )
}

/** One setting: what it is, its control at the right, and below it what a change came to. */
export function SettingRow({
  name,
  text,
  control,
  children
}: {
  readonly name: string
  readonly text?: ReactNode
  /** It has the name of the setting as its accessible name. */
  readonly control?: ReactNode
  /** The status, and content that needs the whole width. */
  readonly children?: ReactNode
}) {
  return (
    <div className="tr-setting">
      <div className="tr-setting-main">
        <div className="tr-setting-text">
          <h2>{name}</h2>
          {text && <p>{text}</p>}
        </div>
        {control}
      </div>
      {children}
    </div>
  )
}
