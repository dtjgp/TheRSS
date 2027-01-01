import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { DISCOVER_SOURCE_IDS } from '../../../../shared/discover'
import { SOURCE_GROUPS } from '../../../../shared/sourceGroups'
import { defaultRunnerCopy, interestsCopy, providerCopy } from './analysisSettings'
import { localDay } from './common'
import { checkText, connectionsCopy, MCP_TOOLS } from './connections'
import { FOLDER_VARIABLE } from './constants'
import { helpCopy } from './help'
import { currentLanguage, setLanguage } from './language'
import { emptyCopy, TAB_NAMES, TYPE_NAMES, WIKI_NAMES, workListCopy } from './library'
import { projectCopy } from './projects'
import { readingSettingsCopy } from './reading'
import { SETTINGS_TAB_NAMES } from './settings'
import { groupName, sourceName } from './sourceNames'
import { contentDate, sourceBasis, sourceRole, sourcesCopy, sourceStatus } from './sources'
import {
  allTimeText,
  countText,
  dayText,
  legacyCounts,
  meanings,
  rangeText,
  statisticsCopy
} from './statistics'
import { evidenceText, itemKindNames, localTime, receiptHeading, wikiCopy } from './wiki'

/**
 * The English texts of the library, the projects, the knowledge base, the settings, the statistics
 * and the help. Their structure is checked by `languageModules.test.ts`; this checks the words.
 */

/** Step M5-0b owns the shared texts, so here each of them is only a mark. */
const { marked } = vi.hoisted(() => {
  const marked = (value: unknown): unknown => {
    if (typeof value === 'string') return 'Shared text'
    if (typeof value === 'function') return () => 'Shared text'
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).map(([name, part]) => [name, marked(part)]))
  }
  return { marked: (value: object) => marked({ ...value }) as object }
})
vi.mock('./en/common', async (load) => marked(await load<object>()))
vi.mock('./en/reasons', async (load) => marked(await load<object>()))

beforeAll(() => setLanguage('en'))
afterAll(() => setLanguage('zh'))

/** Every text, and every function with plain values in the place of what it is given. */
function textsIn(value: unknown): readonly string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(textsIn)
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : []
}
const WRITTEN = [
  ...['analysisSettings', 'connections', 'help', 'library', 'projects', 'reading', 'settings'],
  ...['sourceNames', 'sources', 'statistics', 'wiki']
]

describe.each(WRITTEN)('the English of %s', (name) => {
  it('is no copy of the Chinese, and has no Chinese letter', async () => {
    const texts = textsIn({ ...(await import(`./en/${name}.ts`)) })
    expect(texts.filter((text) => /\p{Script=Han}|[，。：；？！（）、]/u.test(text))).toEqual([])
  })

  it('follows the rules of the contract for the words', async () => {
    const texts = textsIn({ ...(await import(`./en/${name}.ts`)) })
    // “successfully” and “please” say nothing, and a sentence begins with a capital letter.
    expect(texts.filter((text) => /successfully|\bplease\b/iu.test(text))).toEqual([])
    const isCode = /^(?:npm|codex|claude|https?)\b|_/u
    expect(texts.filter((text) => /^\p{Ll}/u.test(text) && !isCode.test(text))).toEqual([])
    // One kind of apostrophe and of quotation marks.
    expect(texts.filter((text) => /['"]/u.test(text))).toEqual([])
  })
})

describe('the terms of the contract', () => {
  it('names the pages of the settings, the tabs and the filters', () => {
    expect(Object.values(SETTINGS_TAB_NAMES)).toEqual([
      ...['Sources', 'Reading', 'Analysis', 'Integrations', 'Appearance']
    ])
    expect(Object.values(TAB_NAMES)).toEqual(['Read later', 'Saved', 'Analyzed', 'Dismissed'])
    expect(workListCopy.wiki).toBe('Knowledge base')
    expect(interestsCopy.name).toBe('Research background')
  })

  it('names the writes to the knowledge base, the statistics and the old records', () => {
    expect(wikiCopy.title).toEqual({
      ...{ promotion: 'Add to knowledge base', inbox: 'Capture to Inbox' }
    })
    expect([wikiCopy.promote, wikiCopy.capture]).toEqual([
      ...['Add to knowledge base…', 'Capture to Inbox…']
    ])
    expect(wikiCopy.confirm).toEqual({
      ...{ promotion: 'Add to knowledge base…', inbox: 'Capture to Inbox…' }
    })
    const { searches, results, analyses, legacy } = statisticsCopy
    expect([searches, results, analyses, legacy]).toEqual([
      ...['Searches', 'Results', 'Analyses', 'Historical data']
    ])
  })

  it('says “Try again” for a repetition and “Reload” for another reading', () => {
    for (const text of [workListCopy.retry, statisticsCopy.retry, wikiCopy.retry])
      expect(text).toBe('Try again')
    for (const { retry } of [interestsCopy, providerCopy, connectionsCopy, readingSettingsCopy])
      expect(retry).toBe('Reload')
    expect(sourcesCopy.retry).toBe('Reload')
  })
})

describe('texts with a number: 0, 1 and 2', () => {
  const three = (text: (count: number) => string) => [0, 1, 2].map(text)
  it('of the library and the projects', () => {
    expect(three(workListCopy.all)).toEqual(['0 items', '1 item', '2 items'])
    expect(three(workListCopy.more)).toEqual(['Show 0 more', 'Show 1 more', 'Show 2 more'])
    expect(three((count) => workListCopy.shown(count, 2))).toEqual([
      ...['Showing 0 of 2', 'Showing 1 of 2', 'Showing 2 of 2']
    ])
    expect(three((total) => projectCopy.count({ total, kind: 'papers' }))).toEqual([
      ...['0 papers', '1 paper', '2 papers']
    ])
    expect(three((total) => projectCopy.count({ total, kind: 'mixed' }))).toEqual([
      ...['0 items', '1 item', '2 items']
    ])
    expect(projectCopy.count({ total: 2, kind: 'unknown' })).toBe('2 items')
    expect(projectCopy.count({ total: null, kind: 'unknown' })).toBe('')
  })

  it('of the settings', () => {
    expect(three((count) => sourcesCopy.enabled(count, 4))).toEqual([
      ...['0 of 4 on', '1 of 4 on', '2 of 4 on']
    ])
    expect(three((total) => sourcesCopy.enabled(null, total))).toEqual([
      ...['0 sources', '1 source', '2 sources']
    ])
    expect(three(sourcesCopy.dropped)).toEqual([
      '0 saved sources are no longer available',
      '1 saved source is no longer available',
      '2 saved sources are no longer available'
    ])
    expect(three((length) => interestsCopy.count(length, 2000))).toEqual([
      ...['0 / 2,000 characters', '1 / 2,000 characters', '2 / 2,000 characters']
    ])
    expect(three(interestsCopy.long)).toEqual([
      'Use at most 0 characters. Shorten the text, then save.',
      'Use at most 1 character. Shorten the text, then save.',
      'Use at most 2 characters. Shorten the text, then save.'
    ])
  })

  it('of the statistics', () => {
    expect(three(statisticsCopy.others)).toEqual([
      ...['0 other sources', '1 other source', '2 other sources']
    ])
    expect(three(statisticsCopy.showAll)).toEqual([
      ...['Show all 0 sources', 'Show 1 source', 'Show all 2 sources']
    ])
    expect(three(statisticsCopy.showFirst)).toEqual([
      ...['Show only the top 0 sources', 'Show only the top source', 'Show only the top 2 sources']
    ])
    const day = { date: '2026-12-28', analyses: 0, legacyToday: 0 }
    expect(three((count) => dayText({ ...day, searches: count, results: count }))).toEqual([
      ...['Dec 28: 0 results, 0 searches', 'Dec 28: 1 result, 1 search'],
      'Dec 28: 2 results, 2 searches'
    ])
    expect(
      three((count) =>
        allTimeText({ searches: count, results: count, analyses: count, analyzedPapers: count })
      )
    ).toEqual([
      'All time: 0 searches, 0 results and 0 analyses. 0 papers analyzed.',
      'All time: 1 search, 1 result and 1 analysis. 1 paper analyzed.',
      'All time: 2 searches, 2 results and 2 analyses. 2 papers analyzed.'
    ])
  })

  it('of the preview for the knowledge base', () => {
    expect(three((pages) => wikiCopy.pdfSize(pages, 2_000_000))).toEqual([
      ...['0 pages, 2 MB', '1 page, 2 MB', '2 pages, 2 MB']
    ])
    expect(three((bytes) => wikiCopy.pdfSize(3, bytes))).toEqual([
      ...['3 pages, 0 bytes', '3 pages, 1 byte', '3 pages, 2 bytes']
    ])
    expect(wikiCopy.pdfSize(3, 2_500)).toBe('3 pages, 2.5 KB')
  })
})

describe('numbers, dates and times', () => {
  it('are written as in the contract', () => {
    expect(countText(1234)).toBe('1,234')
    expect(rangeText('2026-12-24', '2026-12-30')).toBe('Dec 24–30, 2026')
    expect(rangeText('2025-12-31', '2026-12-30')).toBe('Dec 31, 2025 – Dec 30, 2026')
    expect(localTime(new Date(2026, 11, 5, 15, 5).toISOString())).toBe('Dec 5, 15:05')
    expect(providerCopy.testedAt(new Date(2026, 11, 5, 15, 5).toISOString())).toBe(
      'Tested on Dec 5, 2026, 15:05'
    )
    expect(connectionsCopy.checkedAt(new Date(2026, 11, 5, 15, 5).toISOString())).toBe(
      'Checked on Dec 5, 15:05'
    )
    const legacy = { inRange: 1200, allTime: 5200 }
    expect(legacyCounts({ ...legacy, firstDate: '2025-11-02', lastDate: '2026-12-29' })).toBe(
      '1,200 in this range, 5,200 in total. First on Nov 2, 2025, last on Dec 29, 2026.'
    )
  })

  it('say what the date of a stored item is', () => {
    const item = {
      ...{ id: 'x', source: 'folo:64', title: 'T', summary: '', url: 'https://example.org/' },
      ...{ publishedAt: '2025-11-04T23:00:00.000Z', updatedAt: '2025-11-04T23:00:00.000Z' }
    } as unknown as Parameters<typeof contentDate>[0]
    const date = (more: object) => contentDate({ ...item, ...more } as typeof item)
    expect(date({})).toBe('Published on Nov 4, 2025')
    expect(date({ updatedAt: '2025-11-09T23:00:00.000Z' })).toBe('Updated on Nov 9, 2025')
    expect(date({ source: 'arxiv' })).toBe('Submitted on Nov 4, 2025')
    expect(
      date({
        ...{ source: 'folo:611', summary: '某期刊 2025年10月' },
        publishedAt: '2025-10-01T00:00:00.000Z'
      })
    ).toBe('Published in Oct 2025')
    expect(sourcesCopy.latestDayOf('2025-12-05T00:00:00.000Z')).toBe(
      'Latest day of submissions: Dec 5, 2025'
    )
  })
})

describe('the 22 sources in English', () => {
  it('each have a name, a description and a reason without a Chinese letter', () => {
    expect(DISCOVER_SOURCE_IDS).toHaveLength(22)
    const texts = DISCOVER_SOURCE_IDS.flatMap((source) => [
      ...[sourceName(source), sourceRole(source), sourceBasis(source)]
    ])
    expect(texts.filter((text) => text === '' || /\p{Script=Han}/u.test(text))).toEqual([])
    // Two sources can be of one kind, but each has a reason of its own.
    expect(new Set(DISCOVER_SOURCE_IDS.map(sourceBasis)).size).toBe(22)
    expect(new Set(DISCOVER_SOURCE_IDS.map(sourceName)).size).toBe(22)
  })

  it('say how a source was found', () => {
    expect(sourceBasis('arxiv')).toMatch(/ \(added as an official source\)$/u)
    expect(sourceBasis('folo:182')).toMatch(/ \(from the Folo list of 1,543 sources\)$/u)
  })

  it('keep the names that have no Chinese letter', () => {
    setLanguage('zh')
    const chinese = DISCOVER_SOURCE_IDS.map(sourceName)
    setLanguage('en')
    const changed = DISCOVER_SOURCE_IDS.filter((id, index) => sourceName(id) !== chinese[index])
    expect([...changed].sort()).toEqual([
      ...['folo:177', 'folo:208', 'folo:302', 'folo:523'],
      ...['folo:611', 'folo:77', 'folo:84', 'folo:93']
    ])
  })

  it('have the names of their five groups', () => {
    expect(SOURCE_GROUPS.map(({ id }) => groupName(id))).toEqual([
      ...['Papers and literature', 'Code and models', 'Research organizations'],
      ...['Technology and community', 'Business and policy']
    ])
    expect(groupName('another')).toBe('another')
  })

  it('say the state, its problem and its origin', () => {
    const observedAt = new Date(2026, 11, 5, 15, 5).toISOString()
    const when = `${localDay(observedAt)}, 15:05`
    const status = (more: object) =>
      sourceStatus({ errorMessage: null, observedAt, context: 'discover', ...more } as never, false)
    expect(sourceStatus(undefined, false)).toEqual({ text: 'Not checked yet', isProblem: false })
    expect(sourceStatus(undefined, true)).toEqual({ text: 'Refreshing', isProblem: false })
    expect(status({ status: 'healthy' }).text).toBe(`OK · Last search, ${when}`)
    expect(status({ status: 'healthy', context: 'source' }).text).toBe(
      `OK · Separate refresh, ${when}`
    )
    expect(status({ status: 'no_results' }).text).toBe(`No matches in the last search, ${when}`)
    expect(status({ status: 'no_results', context: 'source' }).text).toBe(
      `This source has no content, ${when}`
    )
    expect(status({ status: 'healthy', observedAt: null }).text).toBe('OK · Last search')
    const failed = status({ status: 'failed', errorMessage: 'fetch failed' })
    expect(failed.isProblem).toBe(true)
    expect(failed.text).toMatch(/^Failed: .+ · Last search, /u)
    expect(status({ status: 'partial' }).text).toMatch(/^Partly failed: /u)
  })
})

describe('the knowledge base in English', () => {
  it('has a result for every check, and a remedy for every problem', () => {
    for (const id of ['vault-root', 'required-files', 'paper-directories', 'env-override', 'new'])
      for (const origin of ['env', 'custom', 'default'] as const) {
        const { text, remedy } = checkText({ id, status: 'error' }, origin)
        expect(`${text} ${remedy}`).not.toMatch(/\p{Script=Han}|null/u)
        const passed = checkText({ id, status: 'ok' }, origin)
        expect(passed.text).not.toMatch(/\p{Script=Han}/u)
        expect(passed.remedy).toBeNull()
      }
    expect(checkText({ id: 'new', status: 'ok' }, 'custom').text).toBe('One check passed.')
    expect(checkText({ id: 'vault-root', status: 'error' }, 'env').remedy).toContain(
      FOLDER_VARIABLE
    )
  })

  it('changes only the fixed sentences of the main process', () => {
    expect(evidenceText('Another sentence.')).toBe('Another sentence.')
    const known =
      'The note is based on a locally verified full-text PDF. Author-reported results are not reproduced results.'
    expect(evidenceText(known)).toMatch(/^The note is based on /u)
    expect(receiptHeading('completed', 'promotion')).toBe('Added to the knowledge base')
    expect(receiptHeading('completed', 'inbox')).toBe('Captured to Inbox')
    for (const kind of ['promotion', 'inbox'] as const) {
      expect(receiptHeading('partial', kind)).toBe('Only partly written')
      expect(receiptHeading('skipped', kind)).toBe(wikiCopy.canceled)
      // Every other status is no success.
      for (const status of ['running', 'blocked', 'failed'] as const)
        expect(receiptHeading(status as 'failed', kind)).toBe('Not completed')
    }
    expect(Object.values(itemKindNames)).toEqual([
      ...['Paper', 'Repository', 'Article', 'Model', 'Dataset', 'Post']
    ])
  })
})

describe('the help in English', () => {
  it('has the keys and tools of the Chinese one', () => {
    const read = () => [helpCopy.keys, helpCopy.mcpTools].map((all) => all.map(([name]) => name))
    const english = read()
    setLanguage('zh')
    expect(read()).toEqual(english)
    setLanguage('en')
    expect(helpCopy.mcpTools.map(([name]) => name)).toEqual([...MCP_TOOLS])
  })

  it('says in both languages which texts of the system follow the language of macOS', () => {
    for (const language of ['en', 'zh'] as const) {
      setLanguage(language)
      expect(helpCopy.systemLanguage).toContain('Mac')
      expect(helpCopy.systemLanguage).toMatch(
        language === 'en' ? /“Edit” menu.*“About”.*VoiceOver/u : /“编辑”菜单.*“关于”.*旁白/u
      )
    }
    setLanguage('en')
  })
})

it('explains the old records only when there are some, and names them alike', () => {
  expect(meanings(false).map(([term]) => term)).toEqual([
    ...['Searches', 'Results', 'Analyses', 'Papers', 'Source']
  ])
  expect(meanings(true).at(-1)![0]).toBe('Historical data')
  expect(Object.values(TYPE_NAMES)).toEqual(['All', 'Papers', 'Code and models', 'Articles'])
  expect(Object.values(WIKI_NAMES)).toEqual([
    'All',
    'In knowledge base',
    'Not in it or not confirmed'
  ])
  expect(Object.values(emptyCopy).every(({ heading }) => heading === 'Nothing here yet')).toBe(true)
  expect(defaultRunnerCopy.available('Codex')).toBe('Codex (available)')
  expect(currentLanguage()).toBe('en')
})
