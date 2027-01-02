import { useLayoutEffect, useRef, useState } from 'react'
import { graphNodeDisplayLabel } from '../../../../../shared/readerDisplay'
import { IconButton } from '../../components/controls'
import { detailCopy } from '../../copy/detail'
import { fitText } from './cardText'
import type { Relation } from './relations'

const copy = detailCopy.relations

const WIDTH = 700
const HEIGHT = 330
const MIDDLE = { x: WIDTH / 2, y: HEIGHT / 2, width: 160 }
const CARD = { left: 115, right: WIDTH - 115, width: 190, height: 48, radius: 10 }
const MOST_CARDS = 4
/** The text in a card, in font sizes; the name in the middle is a little heavier. */
const CARD_TEXT = 13
const MIDDLE_TEXT = 10.5
/** In tenths, because the sum of decimal fractions is not exact. */
const ZOOM = { least: 6, most: 16, step: 2 }

const shorten = (kind: Relation['kind'], label: string, width: number): string =>
  fitText(
    graphNodeDisplayLabel({ kind: kind === 'paper' ? 'paper' : 'tag', label }, Infinity),
    width
  )

function Card({
  relation,
  y,
  selected,
  onSelect
}: {
  readonly relation: Relation
  readonly y: number
  readonly selected: boolean
  readonly onSelect: () => void
}) {
  const x = CARD[relation.side]
  return (
    <g
      className={selected ? 'tr-graph-node tr-graph-node--selected' : 'tr-graph-node'}
      onClick={onSelect}
    >
      <rect
        x={x - CARD.width / 2}
        y={y - CARD.height / 2}
        width={CARD.width}
        height={CARD.height}
        rx={CARD.radius}
      />
      <text className="tr-graph-kind" x={x} y={y - 6}>
        {copy.kinds[relation.kind]}
      </text>
      <text x={x} y={y + 12}>
        {shorten(relation.kind, relation.label, CARD_TEXT)}
      </text>
    </g>
  )
}

/** From the middle of the paper card to the inner end of another card. */
function edgePath(side: Relation['side'], y: number): string {
  const sign = side === 'left' ? -1 : 1
  const from = MIDDLE.x + (sign * MIDDLE.width) / 2
  const to = CARD[side] - (sign * CARD.width) / 2
  const middle = (from + to) / 2
  return `M${from} ${MIDDLE.y}C${middle} ${MIDDLE.y} ${middle} ${y} ${to} ${y}`
}

/**
 * The first relations of each side around the paper. It repeats a part of the list below, so it is
 * hidden from screen readers and takes no focus; the list has the same actions for the keyboard.
 */
export function RelationsGraph({
  title,
  relations,
  selected,
  onSelect
}: {
  readonly title: string
  readonly relations: readonly Relation[]
  readonly selected: string | undefined
  readonly onSelect: (id: string) => void
}) {
  const [zoom, setZoom] = useState(10)
  const scrollRef = useRef<HTMLDivElement>(null)
  /** The part of the graph in the middle of its area, which stays there when the size changes. */
  const middle = useRef({ x: 0.5, y: 0.5 })
  const buttonsRef = useRef<HTMLDivElement>(null)
  const zoomBy = (step: number) => {
    const area = scrollRef.current!
    if (area.scrollWidth > area.clientWidth)
      middle.current = {
        x: (area.scrollLeft + area.clientWidth / 2) / area.scrollWidth,
        y: (area.scrollTop + area.clientHeight / 2) / area.scrollHeight
      }
    setZoom(zoom + step)
  }
  useLayoutEffect(() => {
    const area = scrollRef.current!
    area.scrollLeft = middle.current.x * area.scrollWidth - area.clientWidth / 2
    area.scrollTop = middle.current.y * area.scrollHeight - area.clientHeight / 2
    // At the end of the range the pressed button is disabled and would lose the focus.
    const isLost =
      buttonsRef.current!.querySelector(':scope > :disabled') === document.activeElement
    if (isLost) buttonsRef.current!.querySelector<HTMLElement>(':scope > :enabled')?.focus()
  }, [zoom])
  const sides = (['left', 'right'] as const).map((side) => {
    const all = relations.filter((relation) => relation.side === side)
    const shown = all.slice(0, MOST_CARDS)
    const cards = shown.map((relation, index) => ({
      relation,
      y: (HEIGHT * (index + 1)) / (shown.length + 1)
    }))
    return { side, cards, hidden: all.length - shown.length }
  })
  const cards = sides.flatMap((side) => side.cards)
  return (
    <div className="tr-graph-box">
      {/* The browser makes scroll areas focusable; this one only repeats the list. */}
      <div ref={scrollRef} className="tr-graph-scroll" tabIndex={-1}>
        <svg
          className="tr-graph"
          width={`${zoom * 10}%`}
          viewBox={`0 0 ${(WIDTH * zoom) / 10} ${(HEIGHT * zoom) / 10}`}
          aria-hidden="true"
        >
          <g transform={`scale(${zoom / 10})`}>
            {cards.map(({ relation: { id, side }, y }) => (
              <path
                key={id}
                className={
                  id === selected ? 'tr-graph-edge tr-graph-edge--selected' : 'tr-graph-edge'
                }
                d={edgePath(side, y)}
              />
            ))}
            <g className="tr-graph-paper">
              <rect
                x={MIDDLE.x - MIDDLE.width / 2}
                y={MIDDLE.y - CARD.height / 2}
                width={MIDDLE.width}
                height={CARD.height}
                rx={CARD.radius}
              />
              <text x={MIDDLE.x} y={MIDDLE.y + 5}>
                {shorten('paper', title, MIDDLE_TEXT)}
              </text>
            </g>
            {cards.map(({ relation, y }) => (
              <Card
                key={relation.id}
                relation={relation}
                y={y}
                selected={relation.id === selected}
                onSelect={() => onSelect(relation.id)}
              />
            ))}
          </g>
        </svg>
      </div>
      <div ref={buttonsRef} className="tr-graph-zoom">
        <IconButton
          icon="remove"
          label={copy.zoomOut}
          disabled={zoom <= ZOOM.least}
          onClick={() => zoomBy(-ZOOM.step)}
        />
        <IconButton
          icon="add"
          label={copy.zoomIn}
          disabled={zoom >= ZOOM.most}
          onClick={() => zoomBy(ZOOM.step)}
        />
      </div>
      {sides.some(({ hidden }) => hidden > 0) && (
        <div className="tr-graph-more">
          {sides.map(({ side, hidden }) => (
            <span key={side}>{hidden > 0 && copy.more(hidden)}</span>
          ))}
        </div>
      )}
    </div>
  )
}
