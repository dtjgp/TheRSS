import type { WorkVersion } from '../../../../../shared/library'
import type { ResearchItem } from '../subject'

/** The stored row of an item, as the main process names it in the record of its work. */
export const savedVersion = (item: ResearchItem, externalId: string): WorkVersion => ({
  itemId: item.id,
  source: item.source,
  externalId,
  title: item.title,
  authors: [],
  summary: item.summary.trim() ? item.summary : null,
  url: item.url,
  publishedAt: item.publishedAt,
  obtainedAt: item.publishedAt,
  about: false,
  saved: true
})
