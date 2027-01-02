import { describe, expect, it } from 'vitest'
import { ACTIVE_TODAY_SOURCE_IDS, sourceDisplayName } from '../../../../shared/sourceIdentity'
import { SOURCE_GROUPS } from '../../../../shared/sourceGroups'
import { unfinishedSource } from './discover'
import { groupName, sourceName } from './sourceNames'
import { sourceText } from './statistics'
import { itemOrigin, itemProvenance } from './common'

describe('the names of the sources', () => {
  it('are those of the catalog, except the one that it writes without its space', () => {
    const changed = ACTIVE_TODAY_SOURCE_IDS.filter((id) => sourceName(id) !== sourceDisplayName(id))
    expect(changed).toEqual(['folo:64'])
    expect(sourceName('folo:64')).toBe('Hugging Face')
  })

  it('are the same in the statistics, the lists, the provenance and a search', () => {
    const item = {
      source: 'folo:64',
      url: 'https://example.test/model',
      publishedAt: '2026-12-19T00:00:00.000Z'
    } as const
    expect(sourceText('folo:64')).toBe('Hugging Face')
    expect(itemOrigin(item, 'model', null)).toBe('Hugging Face 模型')
    expect(itemProvenance(item, null)[0]).toEqual({ name: '来源', value: 'Hugging Face' })
    expect(unfinishedSource('folo:64', 'failed')).toBe('Hugging Face（失败）')
  })
})

it('names every group of sources as the contract does', () => {
  expect(SOURCE_GROUPS.map(({ id }) => groupName(id))).toEqual([
    ...['论文与文献', '代码与模型', '研究机构', '技术与社区', '商业与政策']
  ])
  expect(groupName('another')).toBe('another')
})
