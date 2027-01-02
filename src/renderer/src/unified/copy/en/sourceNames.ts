import type { DiscoverySource } from '../../../../../shared/discovery'
import * as zh from '../zh/sourceNames'

/** The sources whose name has Chinese letters, by what they call themselves. */
const NAMES: Readonly<Record<string, string>> = {
  'folo:302': 'Beijing Academy of Artificial Intelligence (BAAI)',
  'folo:611': 'National Center for Philosophy and Social Sciences Documentation',
  'folo:77': 'ScienceNet.cn',
  'folo:208': 'QbitAI',
  'folo:93': 'MIT Technology Review China',
  'folo:84': 'McKinsey',
  'folo:523': 'C114',
  'folo:177': 'The Nikkei'
}
/** The other names are the same in both languages. */
export const sourceName = (source: DiscoverySource): string =>
  NAMES[source] ?? zh.sourceName(source)

const GROUP_NAMES: Readonly<Record<string, string>> = {
  papers: 'Papers and literature',
  code: 'Code and models',
  organizations: 'Research organizations',
  technology: 'Technology and community',
  business: 'Business and policy'
}
export const groupName = (id: string): string => GROUP_NAMES[id] ?? id
