import type { DiscoverySource } from '../../../../../shared/discovery'
import { sourceDisplayName } from '../../../../../shared/sourceIdentity'

/** The catalog writes this one name without its space. Every page takes the names from here. */
export const sourceName = (source: DiscoverySource): string =>
  source === 'folo:64' ? 'Hugging Face' : sourceDisplayName(source)

/** By the identifiers of the shared groups. */
const GROUP_NAMES: Readonly<Record<string, string>> = {
  papers: '论文与文献',
  code: '代码与模型',
  organizations: '研究机构',
  technology: '技术与社区',
  business: '商业与政策'
}
export const groupName = (id: string): string => GROUP_NAMES[id] ?? id
