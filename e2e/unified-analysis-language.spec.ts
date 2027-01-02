import { expect, test, type Locator } from '@playwright/test'
import { ITEM, search } from './support/unifiedDetail'
import { readDatabase } from './support/unifiedLibrary'
import { NAMES, openPage, switchLanguage, type Language } from './support/unifiedLanguage'
import { withTrial } from './support/unifiedTrial'

/** LA12 in the windows: the saved language reaches the main process and the stored version. */

const EVIDENCE = {
  zh: '依据：只有论文摘要。',
  en: 'Based only on the abstract of the paper.'
} as const
const HISTORY = { zh: '分析记录', en: 'Analysis history' } as const
const PROVENANCE = 'Source details'
const MARKS = {
  zh: /已过期|旧格式|无法核对依据/u,
  en: /Out of date|Old format|Can’t verify/u
} as const
const VERSIONS = ['llm-wiki-paper-l1-v3', 'llm-wiki-paper-l1-v3-en']

async function expand(row: Locator): Promise<void> {
  const line = row.getByRole('button').first()
  if ((await line.getAttribute('aria-expanded')) !== 'true') await line.click()
}

test('LA12 换语言只影响之后的分析：等待中的仍为中文版本，旧结果不过期、不翻译', async () => {
  test.setTimeout(90_000)
  await withTrial(async (open) => {
    const { page, control, trial } = open
    page.setDefaultTimeout(8_000)
    const reader = (language: Language) =>
      page.getByRole('region', { name: NAMES[language].reader, exact: true })
    const rows = (language: Language) =>
      reader(language).getByRole('list', { name: HISTORY[language] }).locator(':scope > li')
    const start = (language: Language) =>
      reader(language).getByRole('button', { name: NAMES[language].analysis.start, exact: true })
    const stored = () =>
      readDatabase(trial.profile, (database) =>
        database
          .prepare(
            `SELECT prompt_version AS version, content FROM analysis_artifact
             WHERE item_id = ? ORDER BY created_at`
          )
          .all(ITEM.id)
      ) as { version: string; content: string }[]

    const openAnalyses = async (language: Language): Promise<void> => {
      await openPage(page, language, 'discover')
      await page.getByRole('button', { name: ITEM.title }).click()
      await reader(language)
        .getByRole('tab', { name: new RegExp(`^${NAMES[language].tabs.analysis}`, 'u') })
        .click()
    }

    await search(open, 1, ITEM.summary)
    await openAnalyses('zh')
    await control('pause', 'analysis')
    await start('zh').click()
    await expect.poll(() => control('waiting', 'analysis')).toBe(1)

    await switchLanguage(page, 'en')
    await control('release', 'analysis')
    await expect.poll(() => stored().map(({ version }) => version)).toEqual(VERSIONS.slice(0, 1))
    const [first] = stored()

    await openAnalyses('en')
    await expect(rows('en')).toHaveCount(1)
    await start('en').click()
    await expect(rows('en')).toHaveCount(2)
    expect(stored().map(({ version }) => version)).toEqual(VERSIONS)
    // The old result is still the same one, and nothing made it again.
    expect(stored()[0]).toEqual(first)

    // The newest is on top. Both say what they were made from, in the words of the interface.
    for (const [index, version] of [...VERSIONS].reverse().entries()) {
      const row = rows('en').nth(index)
      await expand(row)
      await expect(row.getByText(EVIDENCE.en, { exact: true })).toBeVisible()
      await expect(row.getByText('这段文字是固定的，只用来检查分析的显示。')).toBeVisible()
      await row.locator('summary').filter({ hasText: PROVENANCE }).click()
      await expect(row.getByText(version, { exact: true })).toBeVisible()
      await expect(row).not.toContainText(MARKS.en)
    }
    await page.screenshot({ path: test.info().outputPath('english.png') })

    await switchLanguage(page, 'zh')
    await openAnalyses('zh')
    await expect(rows('zh')).toHaveCount(2)
    await expect(reader('zh')).not.toContainText(MARKS.zh)
    await expand(rows('zh').first())
    await expect(rows('zh').first().getByText(EVIDENCE.zh, { exact: true })).toBeVisible()
  })
})
