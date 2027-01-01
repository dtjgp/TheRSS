import sourceCatalogData from './sourceCatalogData.json'

export const SOURCE_PRIORITIES = ['A', 'B', 'C'] as const
export type SourcePriority = (typeof SOURCE_PRIORITIES)[number]

export const RESEARCH_AXES = ['MC', 'C6', 'GA', 'SG', 'AB', 'RI'] as const
export type ResearchAxis = (typeof RESEARCH_AXES)[number]

export const SOURCE_ACQUISITION_STATES = [
  'active',
  'configured',
  'rsshub_candidate',
  'adapter_required'
] as const
export type SourceAcquisitionState = (typeof SOURCE_ACQUISITION_STATES)[number]

export interface SourceCatalogEntry {
  readonly priority: SourcePriority
  readonly id: string
  readonly name: string
  readonly url: string
  readonly researchAxes: readonly ResearchAxis[]
  readonly role: string
  readonly acquisition: SourceAcquisitionState
  readonly accessNote: string
  readonly reason: string
  readonly origin: string
}

interface RawSourceCatalogEntry {
  readonly priority: string
  readonly id: string
  readonly name: string
  readonly url: string
  readonly researchAxes: readonly string[]
  readonly role: string
  readonly acquisition: string
  readonly accessNote: string
  readonly reason: string
  readonly origin: string
}

export const RETAINED_SOURCE_CATALOG_IDS = Object.freeze([
  'official:arxiv',
  'folo:10',
  'folo:64',
  'folo:302',
  'folo:611',
  'folo:444',
  'folo:182',
  'folo:77',
  'folo:208',
  'folo:93',
  'folo:84',
  'folo:67',
  'folo:523',
  'folo:253',
  'folo:44',
  'folo:792',
  'folo:79',
  'folo:172',
  'folo:1104',
  'folo:177',
  'folo:257',
  'folo:312'
] as const)

function includesValue<const Values extends readonly string[]>(
  values: Values,
  candidate: string
): candidate is Values[number] {
  return values.some((value) => value === candidate)
}

function requireText(value: string, field: string, id: string): string {
  const normalized = value.trim()
  if (!normalized) throw new Error(`Source catalog entry ${id} has an empty ${field}`)
  return normalized
}

function parseCatalogEntry(raw: RawSourceCatalogEntry): SourceCatalogEntry {
  const id = requireText(raw.id, 'id', raw.id || '<unknown>')
  if (!includesValue(SOURCE_PRIORITIES, raw.priority)) {
    throw new Error(`Source catalog entry ${id} has an invalid priority`)
  }
  if (!includesValue(SOURCE_ACQUISITION_STATES, raw.acquisition)) {
    throw new Error(`Source catalog entry ${id} has an invalid acquisition state`)
  }
  if (raw.researchAxes.length === 0) {
    throw new Error(`Source catalog entry ${id} needs at least one research axis`)
  }
  const researchAxes = raw.researchAxes.map((axis) => {
    if (!includesValue(RESEARCH_AXES, axis)) {
      throw new Error(`Source catalog entry ${id} has an invalid research axis`)
    }
    return axis
  })
  const url = new URL(raw.url)
  if (url.protocol !== 'https:') {
    throw new Error(`Source catalog entry ${id} must use HTTPS`)
  }

  return Object.freeze({
    priority: raw.priority,
    id,
    name: requireText(raw.name, 'name', id),
    url: url.toString(),
    researchAxes: Object.freeze(researchAxes),
    role: requireText(raw.role, 'role', id),
    acquisition: raw.acquisition,
    accessNote: requireText(raw.accessNote, 'access note', id),
    reason: requireText(raw.reason, 'reason', id),
    origin: requireText(raw.origin, 'origin', id)
  })
}

const parsedCatalog = (sourceCatalogData as readonly RawSourceCatalogEntry[]).map(parseCatalogEntry)
const catalogById = new Map(parsedCatalog.map((source) => [source.id, source]))
if (catalogById.size !== parsedCatalog.length)
  throw new Error('Source catalog has duplicate identities')

export const SOURCE_CATALOG: readonly SourceCatalogEntry[] = Object.freeze(
  RETAINED_SOURCE_CATALOG_IDS.map((id) => {
    const source = catalogById.get(id)
    if (!source) throw new Error(`Retained source ${id} is missing from the raw catalog`)
    if (source.acquisition !== 'active') {
      throw new Error(`Retained source ${id} is not marked as an active adapter`)
    }
    return source
  })
)
