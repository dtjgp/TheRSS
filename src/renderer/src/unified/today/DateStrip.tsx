import { useRef } from 'react'
import { selectVisibleDateStrip } from '../../../../shared/readerDisplay'
import { IconButton } from '../components/controls'
import { MenuButton } from '../components/Menu'
import { dayLabel, fullDate, listCopy } from '../copy/common'
import { useFittingCount } from './useFittingCount'

const VISIBLE_EDITIONS = 5

interface DateStripProps {
  readonly dates: readonly string[]
  readonly active: string
  readonly onSelect: (date: string) => void
}

/**
 * The nearest editions on the line of the title, the oldest on the left. The menu lists every
 * date that was returned; it appears as soon as one of them is not on the line.
 */
export function DateStrip(props: DateStripProps) {
  return props.dates.length === 0 ? null : <Strip {...props} />
}

function Strip({ dates, active, onSelect }: DateStripProps) {
  const stripRef = useRef<HTMLDivElement>(null)
  const count = useFittingCount(stripRef, `${dates.join()} ${active}`, VISIBLE_EDITIONS)
  return (
    <div ref={stripRef} className="tr-days" role="group" aria-label={listCopy.chooseDate}>
      {selectVisibleDateStrip(dates, active, count).map((date) => (
        <button
          key={date}
          type="button"
          className="tr-day"
          aria-label={fullDate(date)}
          aria-pressed={date === active}
          onClick={() => onSelect(date)}
        >
          {dayLabel(date, active)}
        </button>
      ))}
      {dates.length > count && (
        <MenuButton
          label={listCopy.moreDates}
          entries={dates.map((date) => ({
            id: date,
            label: fullDate(date),
            checked: date === active,
            onSelect: () => onSelect(date)
          }))}
          trigger={({ expanded, toggle }) => (
            <IconButton
              icon="keyboard_arrow_down"
              label={listCopy.moreDates}
              expanded={expanded}
              opensMenu
              onClick={toggle}
            />
          )}
        />
      )}
    </div>
  )
}
