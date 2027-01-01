import type { KeyboardEvent } from 'react'
import { groupMove, isComposing } from './keyboard'

/** Tabs with one tab stop; Left and Right move between them and open the tab. */
export function Tabs<Id extends string>({
  label,
  tabs,
  active,
  panelId,
  onChange
}: {
  readonly label: string
  readonly tabs: readonly { readonly id: Id; readonly name: string }[]
  readonly active: Id
  readonly panelId: string
  readonly onChange: (id: Id) => void
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isComposing(event)) return
    const index = tabs.findIndex(({ id }) => id === active)
    const next = groupMove(event.key, index, tabs.length, ['ArrowLeft', 'ArrowRight'])
    if (next === null) return
    event.preventDefault()
    onChange(tabs[next]!.id)
    event.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus()
  }
  return (
    <div className="tr-tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map(({ id, name }) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`${panelId}-${id}`}
          aria-selected={id === active}
          aria-controls={panelId}
          tabIndex={id === active ? 0 : -1}
          onClick={() => onChange(id)}
        >
          {name}
        </button>
      ))}
    </div>
  )
}
