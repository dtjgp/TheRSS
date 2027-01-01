import {
  useCallback,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefCallback,
  type RefObject
} from 'react'
import type { WorkRef } from '../app/library'
import { Button, IconButton } from '../components/controls'
import { useOnePress } from '../components/onePress'
import { libraryCopy, readerCopy } from '../copy/common'
import { markLabel, offOf, useWorkMarks, type DetailMark } from './detailActions'

export type ButtonMark = 'saved' | 'queued' | 'dismissed'

export interface MarkButtonsProps {
  /** Null while the work is not known. */
  readonly work: WorkRef | null
  /** A row of a list, or the toolbar of the reader. */
  readonly place: 'row' | 'toolbar'
  /** The buttons in a row. The toolbar has the star and the clock. */
  readonly marks?: readonly ButtonMark[]
  /** The work is known, but what is on screen may not be used now. */
  readonly disabled?: boolean
  /** The same, but only for a moment: the buttons keep the focus and do not look off at once. */
  readonly paused?: boolean
  /** Called before the mark changes, so that a list can remember the next row. */
  readonly onChange?: (mark: ButtonMark, value: boolean) => void
}

const ROW: readonly ButtonMark[] = ['saved', 'queued', 'dismissed']
const TOOLBAR: readonly ButtonMark[] = ['saved', 'queued']

/**
 * A button that waits for an answer is disabled, and the browser takes the focus from it. It gets
 * the focus back when it can be used again, unless the user has moved on.
 */
function useFocusAfterWaiting(waits: boolean): RefObject<HTMLButtonElement | null> {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const hadFocus = useRef(false)
  useLayoutEffect(() => {
    const button = buttonRef.current
    const used = document.activeElement
    if (waits) hadFocus.current = button !== null && used === button
    else {
      if (hadFocus.current && used === document.body) button?.focus({ preventScroll: true })
      hadFocus.current = false
    }
  }, [waits])
  return buttonRef
}

/**
 * “Restore” takes the place of the other buttons and the other way round. The new button gets the
 * focus when one of the old ones had it.
 */
function useFocusInPlace(): RefCallback<HTMLButtonElement> {
  const hadFocus = useRef(false)
  return useCallback((button: HTMLButtonElement) => {
    if (hadFocus.current) button.focus({ preventScroll: true })
    hadFocus.current = false
    return () => {
      // React calls this for all old buttons before it adds the new ones.
      if (document.activeElement === button) hadFocus.current = true
    }
  }, [])
}

function MarkButton({
  name,
  mark,
  isBlocked,
  hint,
  placeRef,
  onPress
}: {
  readonly name: 'saved' | 'queued'
  readonly mark: DetailMark
  /** The work is dismissed. */
  readonly isBlocked: boolean
  readonly hint: string | null
  readonly placeRef: RefCallback<HTMLButtonElement>
  readonly onPress: () => void
}) {
  const isOn = mark.value === true
  const isUnknown = mark.value === null
  const { disabled, paused } = offOf(mark)
  const waitingRef = useFocusAfterWaiting(disabled)
  const buttonRef = useCallback(
    (button: HTMLButtonElement) => {
      waitingRef.current = button
      return placeRef(button)
    },
    [waitingRef, placeRef]
  )
  const looks =
    name === 'saved'
      ? ({ icon: isOn ? 'star_fill1' : 'star', tone: 'star' } as const)
      : ({ icon: isOn ? 'schedule_fill1' : 'schedule' } as const)
  return (
    <IconButton
      {...looks}
      label={markLabel(name, mark.value)}
      {...(isUnknown ? { isUnknown } : { pressed: isOn })}
      disabled={disabled || isBlocked}
      paused={paused}
      {...(hint === null ? {} : { hint })}
      buttonRef={buttonRef}
      onClick={onPress}
    />
  )
}

/**
 * The star, the clock and the button that hides one work, the same on every page. They read and write the
 * library themselves. A dismissed work has only “restore” in its row.
 */
export function MarkButtons({
  work,
  place,
  marks = place === 'row' ? ROW : TOOLBAR,
  disabled = false,
  paused = false,
  onChange
}: MarkButtonsProps) {
  const markOf = useWorkMarks(work)
  const placeRef = useFocusInPlace()
  const onePress = useOnePress(work?.key)
  /** One press can bring “restore” under the same key, so they are one group. */
  const group = (buttons: ReactNode) => (
    <span className="tr-marks" {...onePress}>
      {buttons}
    </span>
  )
  const known = (name: ButtonMark): DetailMark => {
    const mark = markOf(name)
    return {
      value: mark.value,
      canSet: mark.canSet && !disabled && !paused,
      isPaused: (mark.isPaused || (paused && mark.canSet)) && !disabled,
      set: (next) => {
        onChange?.(name, next)
        mark.set(next)
      }
    }
  }
  const dismissed = known('dismissed')
  if (place === 'row' && dismissed.value)
    return group(
      <Button buttonRef={placeRef} {...offOf(dismissed)} onClick={() => dismissed.set(false)}>
        {readerCopy.restore}
      </Button>
    )
  const isBlocked = dismissed.value === true
  const hint = isBlocked ? readerCopy.restoreFirst : work ? null : libraryCopy.unknownWork
  return group(
    marks.map((name) => {
      const mark = known(name)
      if (name !== 'dismissed')
        return (
          <MarkButton
            key={name}
            name={name}
            mark={mark}
            isBlocked={isBlocked}
            hint={hint}
            placeRef={placeRef}
            onPress={() => mark.set(!mark.value)}
          />
        )
      return (
        // Its place is kept, so the other buttons do not move when it appears.
        <span key={name} className="tr-row-later">
          <IconButton
            icon="visibility_off"
            label={markLabel(name, mark.value)}
            isUnknown={mark.value === null}
            {...offOf(mark)}
            {...(hint === null ? {} : { hint })}
            buttonRef={placeRef}
            onClick={() => mark.set(true)}
          />
        </span>
      )
    })
  )
}
