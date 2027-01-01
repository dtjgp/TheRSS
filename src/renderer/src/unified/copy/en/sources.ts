import type { SourceContentItem, SourceHealthDetail } from '../../../../../shared/api'
import type { DiscoverySource } from '../../../../../shared/discovery'
import type { ResearchAxis } from '../../../../../shared/sourceCatalog'
import { hasPublicationMonthOnly } from '../../../../../shared/sourceDate'
import { sourceCatalogId } from '../../../../../shared/sourceIdentity'
import { clockTime } from '../clock'
import { grouped, plural, type Words } from '../language'
import type { SourceStatusText } from '../sources'
import type * as zh from '../zh/sources'
import { localDay } from './common'
import { formatEnFullDate, formatEnMonth, formatEnMonthDay } from './dates'
import { sourceProblemText } from './reasons'

export const sourcesCopy = {
  find: 'Find a source',
  findPlaceholder: 'Name, group or description',
  group: 'Group',
  allGroups: 'All groups',
  onlyProblems: 'Only failed or partly failed',
  nothingFound: 'No matching sources',
  clearFilters: 'Clear filters',
  enabled: (count: number | null, total: number) =>
    count === null
      ? plural(total, '1 source', `${grouped(total)} sources`)
      : `${grouped(count)} of ${grouped(total)} on`,
  forNewSearches: 'Use in new searches',
  switchName: (name: string) => `${name}, use in new searches`,
  atLeastOne: 'Keep at least one source',
  dropped: (count: number) =>
    plural(
      count,
      '1 saved source is no longer available',
      `${grouped(count)} saved sources are no longer available`
    ),
  defaultsUnread: 'Can’t load the default sources.',
  healthUnread: 'Can’t load the state of the sources.',
  retry: 'Reload',

  description: 'Description',
  website: 'Website',
  basis: 'Why it is listed',
  level: 'Level',
  axes: 'Research areas',
  axisList: (axes: readonly ResearchAxis[]) => axes.map((axis) => AXES[axis]).join(', '),

  refresh: 'Refresh',
  refreshing: 'Refreshing',
  refreshingOther: (name: string) => `Refreshing ${name}. Wait until it is done.`,
  noRefresh: {
    github: 'GitHub needs keywords. Search it in “Discover”.',
    trial: 'Not available in the trial',
    unavailable: 'Can’t refresh now',
    unread: 'Checking whether it can be refreshed'
  },
  refreshFailed: 'The refresh failed. You see the earlier content.',
  refreshFailedEmpty: 'The refresh failed',
  refreshPartial: 'Refreshed, but some of the content was not used',

  recent: 'Content of the last 30 days',
  latestDay: 'Latest day of submissions',
  latestDayOf: (time: string) => `Latest day of submissions: ${sourceDay(time)}`,
  reading: 'Loading the content on this Mac',
  contentUnread: 'Can’t load the content on this Mac.',
  neverStored: 'No saved content yet',
  nothingRecent: 'No content in the last 30 days',
  limited: 'Only the latest 200 items are shown',
  openOriginal: 'Open original'
} satisfies Words<typeof zh.sourcesCopy>

const AXES: Readonly<Record<ResearchAxis, string>> = {
  MC: 'Model compression and edge AI',
  C6: 'Communications and 6G',
  GA: 'Green AI and efficient computing',
  SG: 'Smart grid and energy markets',
  AB: 'Agents and behavior',
  RI: 'Research infrastructure'
}

/** What `src/shared/sourceCatalogData.json` says in Chinese: the role and the reason. */
const DESCRIPTIONS: Readonly<Record<string, readonly [role: string, reason: string]>> = {
  arxiv: [
    'Preprints and paper discovery',
    'TheRSS has an adapter with a fixed host for it; covers all current paper topics'
  ],
  github: [
    'Code and reproduction',
    'Open-source implementations, baselines, experiment scripts and evidence of versions'
  ],
  'folo:64': [
    'Model and paper platform',
    'Models, datasets, paper pages and signs of reproducible implementations'
  ],
  'folo:302': [
    'Research organization',
    'Research on large models, foundation models and artificial intelligence'
  ],
  'folo:611': [
    'Social science literature',
    'Finds Chinese research on economics, behavior, policy and mechanisms'
  ],
  'folo:444': [
    'Working papers',
    'Energy markets, industrial organization, and the economics of behavior and policy'
  ],
  'folo:182': [
    'Official research',
    'Research on LLMs, agents, and the capabilities and safety of models'
  ],
  'folo:77': ['Research community', 'Chinese research news, papers and updates from scholars'],
  'folo:208': [
    'AI media',
    'Chinese-language leads on models and research trends; check the original'
  ],
  'folo:93': ['Technology media', 'Trends in frontier AI, chips, energy and their social impact'],
  'folo:84': [
    'Industry research',
    'Background on the energy transition, organizations and decisions; not academic evidence'
  ],
  'folo:67': [
    'AI industry media',
    'Model releases and industry trends; go back to the official source'
  ],
  'folo:523': [
    'Telecom industry media',
    'Updates on operators, 5G/6G and the telecommunications industry'
  ],
  'folo:253': ['Market news', 'Background on energy, the economy and company events'],
  'folo:44': [
    'Engineering community',
    'Leads on open-source systems, hardware and engineering trends'
  ],
  'folo:792': [
    'Open access publisher',
    'Broad coverage, but its journals and papers need a strict check of their quality'
  ],
  'folo:79': ['Technology media', 'Updates on open source, computing systems and hardware'],
  'folo:172': ['Industry media', 'Signs from AI companies, platforms and product ecosystems'],
  'folo:1104': [
    'Hardware media',
    'Background on GPU and CPU performance, power use and hardware releases'
  ],
  'folo:177': ['Industry news', 'Background on semiconductors, energy and Asian supply chains'],
  'folo:257': ['Technology media', 'Platforms, devices and the ecosystem of AI products'],
  'folo:312': ['Technology media', 'Background on AI, networks, hardware and social impact']
}

export const sourceRole = (source: DiscoverySource): string => DESCRIPTIONS[source]?.[0] ?? ''

export function sourceBasis(source: DiscoverySource): string {
  const isOfficial = sourceCatalogId(source).startsWith('official:')
  const origin = isOfficial ? 'added as an official source' : 'from the Folo list of 1,543 sources'
  return `${DESCRIPTIONS[source]?.[1] ?? ''} (${origin})`
}

export function sourceStatus(
  detail: SourceHealthDetail | undefined,
  isRefreshing: boolean
): SourceStatusText {
  if (isRefreshing || detail?.status === 'refreshing')
    return { text: sourcesCopy.refreshing, isProblem: false }
  if (!detail || detail.status === 'idle') return { text: 'Not checked yet', isProblem: false }
  const { status, context, errorMessage, observedAt } = detail
  const isSearch = context === 'discover'
  const time =
    observedAt === null ? '' : `, ${localDay(observedAt)}, ${clockTime(new Date(observedAt))}`
  if (status === 'no_results')
    return {
      text: `${isSearch ? 'No matches in the last search' : 'This source has no content'}${time}`,
      isProblem: false
    }
  const origin = `${isSearch ? 'Last search' : 'Separate refresh'}${time}`
  if (status === 'healthy') return { text: `OK · ${origin}`, isProblem: false }
  const name = status === 'partial' ? 'Partly failed' : 'Failed'
  return { text: `${name}: ${sourceProblemText(errorMessage)} · ${origin}`, isProblem: true }
}

/** The day that the source itself gave, without a change of the time zone. */
function sourceDay(time: string, now = new Date()): string {
  const day = time.slice(0, 10)
  return day.startsWith(`${now.getFullYear()}-`) ? formatEnMonthDay(day) : formatEnFullDate(day)
}

export function contentDate(item: SourceContentItem): string {
  if (item.source === 'arxiv') return `Submitted on ${sourceDay(item.publishedAt)}`
  if (hasPublicationMonthOnly(item))
    return `Published in ${formatEnMonth(item.publishedAt.slice(0, 10))}`
  return Date.parse(item.updatedAt) > Date.parse(item.publishedAt)
    ? `Updated on ${sourceDay(item.updatedAt)}`
    : `Published on ${sourceDay(item.publishedAt)}`
}
