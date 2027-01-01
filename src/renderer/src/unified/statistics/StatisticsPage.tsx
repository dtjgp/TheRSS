import { useId, useRef, useState } from 'react'
import {
  STATISTICS_DAYS,
  type Statistics,
  type StatisticsQuery
} from '../../../../shared/unifiedSettings'
import { Button, LinkButton, LoadingLine, StateBlock } from '../components/controls'
import { Disclosure } from '../components/Disclosure'
import { Select } from '../components/Select'
import {
  allTimeText,
  countText,
  legacyCounts,
  meanings,
  rangeText,
  sourceText,
  statisticsCopy as copy
} from '../copy/statistics'
import { PAGE_NAMES, shortDate } from '../copy/common'
import { useLostFocus } from '../today/useLostFocus'
import { DayChart } from './DayChart'
import { useStatistics } from './useStatistics'

const FIRST_SOURCES = 3

/** The first cell of each row names it; all others are numbers. */
function CountTable({
  label,
  columns,
  rows
}: {
  readonly label: string
  readonly columns: readonly string[]
  readonly rows: readonly {
    readonly id: string
    readonly name: string
    readonly counts: readonly number[]
  }[]
}) {
  return (
    <div className="tr-count-table">
      <table aria-label={label}>
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th key={index} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, name, counts }) => (
            <tr key={id}>
              <th scope="row">{name}</th>
              {counts.map((count, index) => (
                <td key={index}>{countText(count)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function DayTable({
  label,
  statistics: { days, legacyToday }
}: {
  readonly label: string
  readonly statistics: Statistics
}) {
  const columns = [copy.date, copy.searches, copy.results, copy.analyses]
  return (
    <CountTable
      label={label}
      columns={legacyToday ? [...columns, copy.legacy] : columns}
      rows={days.map((day) => ({
        id: day.date,
        name: shortDate(day.date),
        counts: [
          ...[day.searches, day.results, day.analyses],
          ...(legacyToday ? [day.legacyToday] : [])
        ]
      }))}
    />
  )
}

function SourceTable({ sources }: { readonly sources: Statistics['sources'] }) {
  const [showsAll, setShowsAll] = useState(false)
  const others = sources.slice(FIRST_SOURCES)
  const rows = (showsAll ? sources : sources.slice(0, FIRST_SOURCES)).map(
    ({ source, results }) => ({
      ...{ id: source, name: sourceText(source), counts: [results] }
    })
  )
  const rest = {
    ...{ id: 'others', name: copy.others(others.length) },
    counts: [others.reduce((total, { results }) => total + results, 0)]
  }
  return (
    <section className="tr-numbers-part">
      <h2>{copy.sources}</h2>
      <CountTable
        label={copy.sources}
        columns={[copy.source, copy.results]}
        rows={others.length > 0 && !showsAll ? [...rows, rest] : rows}
      />
      {others.length > 0 && (
        <LinkButton onClick={() => setShowsAll(!showsAll)}>
          {showsAll ? copy.showFirst(FIRST_SOURCES) : copy.showAll(sources.length)}
        </LinkButton>
      )}
    </section>
  )
}

function Legacy({ legacy }: { readonly legacy: NonNullable<Statistics['legacyToday']> }) {
  const titleId = useId()
  return (
    <section className="tr-numbers-part" aria-labelledby={titleId}>
      <h2 id={titleId}>{copy.legacy}</h2>
      <p>{copy.legacyText}</p>
      <p>{legacyCounts(legacy)}</p>
    </section>
  )
}

function Numbers({ statistics }: { readonly statistics: Statistics }) {
  const [isTable, setIsTable] = useState(false)
  const { days, inRange, allTime, sources, legacyToday } = statistics
  const isEmpty = inRange.searches + inRange.results + inRange.analyses === 0
  return (
    <>
      <dl className="tr-numbers">
        {(['searches', 'results', 'analyses'] as const).map((field) => (
          <div key={field}>
            <dt>{copy[field]}</dt>
            <dd>{countText(inRange[field])}</dd>
          </div>
        ))}
      </dl>
      <p className="tr-numbers-total">{allTimeText(allTime)}</p>
      {isEmpty ? (
        <section className="tr-numbers-part">
          <p>{copy.empty}</p>
          {/* The table is the only place for the days of the old records. */}
          {legacyToday !== null && legacyToday.inRange > 0 && (
            <DayTable label={copy.dailyCounts} statistics={statistics} />
          )}
        </section>
      ) : (
        <section className="tr-numbers-part">
          <div className="tr-numbers-title">
            <h2>{copy.daily}</h2>
            <Button onClick={() => setIsTable(!isTable)}>
              {isTable ? copy.showChart : copy.showTable}
            </Button>
          </div>
          {isTable ? (
            <DayTable label={copy.daily} statistics={statistics} />
          ) : (
            // Another range starts again at its last day.
            <DayChart key={days.length} days={days} />
          )}
        </section>
      )}
      {sources.length > 0 && <SourceTable sources={sources} />}
      {legacyToday && <Legacy legacy={legacyToday} />}
      <div className="tr-numbers-part">
        <Disclosure label={copy.meaning}>
          <dl className="tr-meanings">
            {meanings(legacyToday !== null).map(([term, text], index) => (
              <div key={index}>
                <dt>{term}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </Disclosure>
      </div>
    </>
  )
}

/** How often this computer searched and analysed. All numbers of the page are from one read. */
export function StatisticsPage() {
  const { days, phase, statistics, choose } = useStatistics()
  const titleRef = useRef<HTMLHeadingElement>(null)
  useLostFocus(titleRef, [])
  return (
    <main className="tr-main">
      <section className="tr-pane" aria-label={PAGE_NAMES.statistics}>
        <div className="tr-page-header">
          <div className="tr-page-title">
            <h1 ref={titleRef} tabIndex={-1}>
              {PAGE_NAMES.statistics}
            </h1>
            <Select
              label={copy.range}
              value={`${days}` as const}
              options={STATISTICS_DAYS.map((value) => ({
                value: `${value}` as const,
                label: copy.days[value]
              }))}
              paused={phase === 'loading'}
              onChange={(value) => choose(Number(value) as StatisticsQuery['days'])}
            />
          </div>
          {statistics && <p>{rangeText(statistics.days[0]!.date, statistics.days.at(-1)!.date)}</p>}
          {/* It is always there, so that a screen reader hears the text. */}
          {statistics && (
            <p className="tr-numbers-problem" role="status">
              {phase === 'failed' && copy.notUpdated}
            </p>
          )}
        </div>
        <div className="tr-scroll tr-statistics">
          {statistics ? (
            <Numbers statistics={statistics} />
          ) : phase === 'failed' ? (
            <StateBlock heading={copy.failed} text={copy.failedText}>
              <div className="tr-state-actions">
                <Button onClick={() => choose(days)}>{copy.retry}</Button>
              </div>
            </StateBlock>
          ) : (
            <LoadingLine>{copy.loading}</LoadingLine>
          )}
        </div>
      </section>
    </main>
  )
}
