import type { WorkRecord, WorkVersion } from '../../../../../shared/library'
import { itemCopy } from '../../copy/common'

const VERSION = /v\d+$/u

/** The version of a paper by its number, for example `v2`; null when the number has none. */
export const versionName = ({ externalId }: Pick<WorkVersion, 'externalId'>): string | null =>
  VERSION.exec(externalId)?.[0] ?? null

export const hasSummary = ({ summary }: { readonly summary: string | null }): boolean =>
  summary !== null && summary.trim() !== ''

/** What a page shows of a row, or what was read of it. A number without a version proves none. */
interface RowText {
  readonly title: string
  readonly summary: string | null
  readonly externalId: string | null
}

/** Blanks, line ends and the two forms of a composed letter are no other text. All else is. */
const plain = (text: string | null): string =>
  (text ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim()

/** Whether the user has seen this text of this version. Only two known versions can differ. */
export function isSameRow(shown: RowText, read: RowText): boolean {
  const [seen, now] = [shown, read].map(({ externalId }) =>
    externalId === null ? null : versionName({ externalId })
  )
  return (
    plain(shown.title) === plain(read.title) &&
    plain(shown.summary) === plain(read.summary) &&
    (!seen || !now || seen === now)
  )
}

/** The first version with a text; the record has the shown one first. */
export const describedVersion = (record: WorkRecord | null): WorkVersion | null =>
  record?.versions.find(hasSummary) ?? null

/** Which version each analysis of a paper was made from, by the item of the analysis. */
export function versionLabels(record: WorkRecord | null): ReadonlyMap<string, string> {
  if (!record || record.entry.itemKind !== 'paper') return new Map()
  return new Map(
    record.versions.map((version) => [version.itemId, versionName(version) ?? itemCopy.noVersion])
  )
}
