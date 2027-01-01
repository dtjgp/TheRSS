import { useCallback, useEffect, useMemo, useRef, type FocusEvent, type RefObject } from 'react'
import { useAppServices, useObservable } from '../app/services'
import { MENU_GAP } from '../components/menuContext'
import { projectForms, type FormPlace, type ProjectForm, type ProjectForms } from './projectForms'

/** One field for the name of a project, wherever it is shown. Null while it is closed. */
export function useProjectForm(place: FormPlace): {
  readonly forms: ProjectForms
  readonly form: ProjectForm | null
} {
  const forms = projectForms(useAppServices())
  return { forms, form: useObservable(forms).get(place) ?? null }
}

/** Tells the forms that this element shows the field, so that a problem is said only once. */
export function useShownForm(
  forms: ProjectForms,
  place: FormPlace,
  ref: RefObject<Element | null>
): void {
  useEffect(() => forms.watch(place, ref.current!), [forms, place, ref])
}

/** Scrolls only the menu or the navigation around this control, and never the page behind it. */
function reveal(control: HTMLElement): void {
  const area = control.parentElement?.closest('.tr-menu, .tr-nav')
  if (!area) return
  const [box, item] = [area.getBoundingClientRect(), control.getBoundingClientRect()]
  const above = box.top + MENU_GAP - item.top
  const below = item.bottom + MENU_GAP - box.bottom
  if (above > 0) area.scrollTop -= above
  else if (below > 0) area.scrollTop += below
}

export type FindFocus = () => HTMLElement | null | undefined

/**
 * Where the focus goes when the control that had it is gone or disabled: to the first of `places`
 * that can take it, which is then in view. A control that still can be used never loses it. The
 * handlers belong to the element around all of these controls.
 */
export function useFocusInside(places: () => readonly FindFocus[]) {
  const hadFocus = useRef(false)
  useEffect(() => {
    const used = document.activeElement
    if (!hadFocus.current || (used !== document.body && !used?.matches(':disabled'))) return
    for (const find of places()) {
      const control = find()
      if (!control || control.matches(':disabled')) continue
      control.focus({ preventScroll: true })
      if (document.activeElement !== control) continue
      reveal(control)
      return
    }
  })
  return useMemo(
    () => ({
      onFocusCapture: () => {
        hadFocus.current = true
      },
      // The browser sends no `blur` for a control that only goes away.
      onBlurCapture: ({ target }: FocusEvent) => {
        // Another window has the focus now, and it comes back to the same control.
        if (target !== document.activeElement) hadFocus.current = false
      }
    }),
    []
  )
}

/**
 * Runs a step after the press that takes the focus away has ended. Before that, nothing may move:
 * the button under the pointer would not get its click.
 */
export function useAfterPress(): (step: () => void) => void {
  const isPressed = useRef(false)
  useEffect(() => {
    const onDown = () => {
      isPressed.current = true
    }
    const onUp = () => {
      isPressed.current = false
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('pointercancel', onUp, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('pointercancel', onUp, true)
    }
  }, [])
  return useCallback((step) => {
    if (!isPressed.current) {
      step()
      return
    }
    const ends = ['pointerup', 'pointercancel'] as const
    const onEnd = () => {
      for (const end of ends) document.removeEventListener(end, onEnd, true)
      // The click comes after the end of the press.
      setTimeout(step)
    }
    for (const end of ends) document.addEventListener(end, onEnd, true)
  }, [])
}
