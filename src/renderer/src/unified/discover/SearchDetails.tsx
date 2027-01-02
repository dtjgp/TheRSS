import type { ReactNode } from 'react'
import { DISCOVER_SOURCE_IDS, type DiscoverSnapshot } from '../../../../shared/discover'
import { Disclosure } from '../components/Disclosure'
import { detailsCopy, discoverCopy, localTime, sourceOutcome } from '../copy/discover'
import { sourceName } from '../copy/sourceNames'

type Entry = readonly [name: string, value: ReactNode]

function Part({
  heading,
  entries
}: {
  readonly heading: string
  readonly entries: readonly Entry[]
}) {
  return (
    <section>
      <h3>{heading}</h3>
      <dl>
        {entries.map(([name, value], index) => (
          <div key={index}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

const listed = (values: readonly string[]): string =>
  values.length ? detailsCopy.list(values) : detailsCopy.none

/**
 * What was asked, planned and found. The plan and the errors were written by a model or a source,
 * so they are shown as text only. A retry keeps the plan, so both times are named.
 */
export function SearchDetails({ snapshot }: { readonly snapshot: DiscoverSnapshot }) {
  const { plan, provenance, sourceOutcomes } = snapshot
  const groups = plan.constraintGroups ?? []
  return (
    <div className="tr-search-details">
      <Disclosure label={detailsCopy.title}>
        <Part
          heading={detailsCopy.search}
          entries={[
            [detailsCopy.time, localTime(snapshot.createdAt)],
            [detailsCopy.status, detailsCopy.statuses[snapshot.status]],
            [discoverCopy.question, snapshot.intent]
          ]}
        />
        <Part
          heading={detailsCopy.plan}
          entries={[
            [detailsCopy.summary, plan.intentSummary],
            [detailsCopy.rationale, plan.rationale],
            [detailsCopy.categories, listed(plan.arxiv.categories)],
            [detailsCopy.keywords, listed(plan.arxiv.keywords)],
            [detailsCopy.excluded, listed(plan.arxiv.excludeKeywords)],
            [detailsCopy.githubKeywords, listed(plan.github.keywords)],
            [detailsCopy.topics, listed(plan.github.topics)],
            [detailsCopy.languages, listed(plan.github.languages)],
            ...(groups.length
              ? [
                  [
                    detailsCopy.constraints,
                    <ul key="groups">
                      {groups.map((terms, index) => (
                        <li key={index}>{detailsCopy.constraint(terms)}</li>
                      ))}
                    </ul>
                  ] as const
                ]
              : [])
          ]}
        />
        <Part
          heading={detailsCopy.outcomes}
          entries={DISCOVER_SOURCE_IDS.map((source) => {
            // Old records do not have the sources that were added later.
            const outcome = sourceOutcomes[source] ?? {
              status: 'not_searched',
              resultCount: 0,
              error: null
            }
            return [
              sourceName(source),
              <span key={source}>
                {sourceOutcome(outcome)}
                {outcome.error && <small>{outcome.error}</small>}
              </span>
            ]
          })}
        />
        <Part
          heading={detailsCopy.origin}
          entries={[
            [detailsCopy.runner, detailsCopy.runnerValue(snapshot.runner, provenance.providerName)],
            [detailsCopy.model, provenance.model],
            [detailsCopy.prompt, provenance.promptVersion],
            [
              detailsCopy.personal,
              provenance.personalizationApplied ? detailsCopy.yes : detailsCopy.no
            ],
            [detailsCopy.hash, provenance.inputHash],
            [detailsCopy.planTime, localTime(provenance.createdAt)]
          ]}
        />
      </Disclosure>
    </div>
  )
}
