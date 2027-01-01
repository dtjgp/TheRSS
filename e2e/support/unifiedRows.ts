import type { Page } from '@playwright/test'
import type { OpenTrial } from './unifiedTrial'
import { changeDatabase } from './unifiedWiki'

/** Rows that another program writes while the window is open. */

interface Row {
  readonly id: string
  readonly source: string
  readonly kind: string
  readonly externalId: string
  readonly title: string
  readonly summary: string
  readonly url: string
  readonly triage: string
}

const insert = ({ id, source, kind, externalId, title, summary, url, triage }: Row): string =>
  `INSERT INTO discovery_item(
     id, source, item_kind, external_id, title, summary, url, published_at, updated_at,
     authors_json, categories_json, topics_json, score, excluded, reasons_json,
     in_daily_inbox, triage_state, triage_updated_at, first_seen_at, last_seen_at
   ) VALUES ('${id}', '${source}', '${kind}', '${externalId}', '${title}', '${summary}',
     '${url}', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '[]', '[]', '[]', 1, 0,
     '[]', 0, '${triage}', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z',
     '2026-12-01T00:00:00.000Z');`

/** Another program stores a row, so that the page reads everything again at the next focus. */
export const storeRow = (
  open: OpenTrial,
  id: string,
  externalId: string,
  { source = 'github', kind = 'repository', triage = 'viewed', summary = 'Synthetic.' } = {}
): void =>
  changeDatabase(
    open,
    insert({
      ...{ id, source, kind, externalId, triage, summary },
      ...{ title: 'Another title', url: `https://example.test/${externalId}` }
    })
  )

/** Adds stored versions of a paper, like a refresh of the old interface. */
export const addVersions = (
  open: OpenTrial,
  id: string,
  title: string,
  names: readonly string[],
  summary = 'Synthetic.'
): void =>
  changeDatabase(
    open,
    names
      .map((name) =>
        insert({
          ...{ id: `arxiv:${id}${name}`, source: 'arxiv', kind: 'paper', triage: 'viewed' },
          ...{ externalId: `${id}${name}`, title: `${title} ${name}`, summary },
          url: `https://arxiv.org/abs/${id}${name}`
        })
      )
      .join('\n')
  )

export const focusWindow = (page: Page): Promise<boolean> =>
  page.evaluate(() => window.dispatchEvent(new Event('focus')))
