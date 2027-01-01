import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, type Locator, type Page } from '@playwright/test'
import { NAMES, type Language } from './unifiedLanguage'

/**
 * The names of the library, the projects, the statistics, the settings, the help and the knowledge
 * base in both languages. Like `NAMES`, they are written once more and not taken from the copy.
 */
const zh = {
  pages: { library: '资料库', statistics: '统计' },
  library: {
    list: '资料库列表',
    tabs: { queued: '待读', saved: '收藏', analyzed: '已分析', dismissed: '已忽略' },
    empty: '这里还没有内容',
    type: '类型',
    code: '代码与模型',
    wiki: '知识库',
    noMatch: '没有符合筛选的内容',
    clearFilters: '清除筛选',
    failed: '读不到资料库',
    dismissedNow: '已忽略'
  },
  projects: {
    create: '新建项目',
    name: '项目名称',
    save: '保存',
    blank: '请输入项目名称',
    duplicate: '已有同名项目',
    empty: '项目里还没有论文',
    rename: '改名',
    remove: '删除项目',
    removeNow: '删除',
    cancel: '取消'
  },
  statistics: {
    empty: '这段时间没有检索或分析',
    failed: '现在读不到统计',
    chart: '每日返回记录',
    showTable: '看表格',
    showChart: '看图表',
    range: '时间范围',
    legacy: '历史数据'
  },
  settings: {
    tabs: { sources: '信息源', reading: '阅读资料', analysis: '分析', connections: '连接' },
    find: '查找信息源',
    nothingFound: '没有符合的信息源',
    clearFilters: '清除筛选',
    onlyProblems: '只看失败或部分失败',
    choose: '选择',
    stop: '停止使用',
    cancel: '取消',
    advanced: '高级：子文件夹',
    dailyFolder: '日报子文件夹',
    invalidFolder: '请填写报告文件夹内的相对路径',
    saved: '已保存',
    save: '保存',
    fields: { name: '名称', address: '地址', model: '模型' },
    invalidAddress: /^请检查地址。/u,
    test: '测试连接',
    connected: '连接成功',
    clearKey: '清除密钥',
    background: '研究背景',
    backgroundUnread: '现在读不到研究背景。',
    reload: '重新读取',
    saveBackground: '保存研究背景',
    ready: '可用',
    incomplete: '不完整',
    recheck: '重新检查',
    remedy: /^处理办法：/u,
    refreshedInPart: '刷新完成，部分内容没有采用',
    unknown: '不能确认是否已保存。这里显示的是现在已保存的设置。',
    theme: '主题'
  },
  helpTitle: 'TheRSS 帮助',
  wiki: {
    entries: { promotion: '提升到知识库…', inbox: '采集到知识库 Inbox…' },
    titles: { promotion: '提升到知识库', inbox: '采集到知识库 Inbox' },
    prepare: '准备预览',
    preparing: '正在准备预览',
    preview: '将写入知识库的内容',
    blocked: '现在不能写入',
    technical: '技术详情',
    confirm: { promotion: '写入知识库…', inbox: '写入知识库…' },
    canceled: '已取消，没有写入知识库。',
    added: { promotion: '已写入知识库', inbox: '已写入知识库' },
    partial: '写入没有全部完成',
    noAnswer: '没有得到写入结果，不能确认是否写入文件。请先检查知识库。',
    last: '上次的结果',
    close: '关闭'
  }
}
const en: typeof zh = {
  pages: { library: 'Library', statistics: 'Statistics' },
  library: {
    list: 'Library list',
    tabs: { queued: 'Read later', saved: 'Saved', analyzed: 'Analyzed', dismissed: 'Dismissed' },
    empty: 'Nothing here yet',
    type: 'Type',
    code: 'Code and models',
    wiki: 'Knowledge base',
    noMatch: 'Nothing matches the filters',
    clearFilters: 'Clear filters',
    failed: 'Can’t load the library',
    dismissedNow: 'Dismissed'
  },
  projects: {
    create: 'New project',
    name: 'Project name',
    save: 'Save',
    blank: 'Enter a project name',
    duplicate: 'A project with this name already exists',
    empty: 'No papers in this project yet',
    rename: 'Rename',
    remove: 'Delete project',
    removeNow: 'Delete',
    cancel: 'Cancel'
  },
  statistics: {
    empty: 'No searches or analyses in this period',
    failed: 'Can’t load the statistics',
    chart: 'Results per day',
    showTable: 'Show table',
    showChart: 'Show chart',
    range: 'Time range',
    legacy: 'Historical data'
  },
  settings: {
    tabs: {
      ...{ sources: 'Sources', reading: 'Reading', analysis: 'Analysis' },
      connections: 'Integrations'
    },
    find: 'Find a source',
    nothingFound: 'No matching sources',
    clearFilters: 'Clear filters',
    onlyProblems: 'Only failed or partly failed',
    choose: 'Choose',
    stop: 'Stop using',
    cancel: 'Cancel',
    advanced: 'Advanced: subfolders',
    dailyFolder: 'Daily report subfolder',
    invalidFolder: 'Enter relative paths inside the report folder',
    saved: 'Saved',
    save: 'Save',
    fields: { name: 'Name', address: 'Address', model: 'Model' },
    invalidAddress: /^Check the address\./u,
    test: 'Test connection',
    connected: 'Connected',
    clearKey: 'Clear key',
    background: 'Research background',
    backgroundUnread: 'Can’t load the research background.',
    reload: 'Reload',
    saveBackground: 'Save research background',
    ready: 'Available',
    incomplete: 'Incomplete',
    recheck: 'Check again',
    remedy: /^What to do: /u,
    refreshedInPart: 'Refreshed, but some of the content was not used',
    unknown: 'Can’t confirm that this was saved. You see the settings that are saved now.',
    theme: 'Theme'
  },
  helpTitle: 'TheRSS help',
  wiki: {
    entries: { promotion: 'Add to knowledge base…', inbox: 'Capture to Inbox…' },
    titles: { promotion: 'Add to knowledge base', inbox: 'Capture to Inbox' },
    prepare: 'Prepare preview',
    preparing: 'Preparing the preview',
    preview: 'What will be written to the knowledge base',
    blocked: 'Can’t write now',
    technical: 'Technical details',
    confirm: { promotion: 'Add to knowledge base…', inbox: 'Capture to Inbox…' },
    canceled: 'Canceled. Nothing was written to the knowledge base.',
    added: { promotion: 'Added to the knowledge base', inbox: 'Captured to Inbox' },
    partial: 'Only partly written',
    noAnswer:
      'There was no reply, so it is not known whether files were written. Check the knowledge base first.',
    last: 'Last result',
    close: 'Close'
  }
}
export const MORE: Readonly<Record<Language, typeof zh>> = { zh, en }

const navigation = (page: Page, language: Language): Locator =>
  page.getByRole('navigation', { name: NAMES[language].navigation })

/** A page of the navigation, or a project of the user by its name. */
export const openPlace = (page: Page, language: Language, name: string) =>
  navigation(page, language).getByRole('button', { name, exact: true }).click()

export async function openSettings(
  page: Page,
  language: Language,
  tab: keyof typeof zh.settings.tabs
): Promise<void> {
  await page.getByRole('button', { name: NAMES[language].pages.settings, exact: true }).click()
  await page.getByRole('tab', { name: MORE[language].settings.tabs[tab], exact: true }).click()
}

/** Creates a project in the navigation. The field stays open when it is refused. */
export async function createProject(page: Page, language: Language, name: string): Promise<void> {
  const { projects } = MORE[language]
  const field = page.getByRole('textbox', { name: projects.name, exact: true })
  if ((await field.count()) === 0) await openPlace(page, language, projects.create)
  await field.fill(name)
  await field.press('Enter')
}

const DAY = 86_400_000
/** Two weeks of searches, and old records that are counted apart. */
export function fillStatistics(profile: string): void {
  const database = new Database(join(profile, 'therss.sqlite'))
  try {
    const session = database.prepare(
      "INSERT INTO discover_session VALUES (?, '1234', 'codex', 'completed', '{}', '{}', ?)"
    )
    const result = database.prepare(
      `INSERT INTO discover_result VALUES (?, ?, ?, 'paper', ?, '1234', '',
         'https://example.test', ?, ?, '[]', '[]', '[]', NULL, NULL, 1, '[]', ?)`
    )
    const sources = ['arxiv', 'arxiv', 'github', 'folo:302', 'folo:611', 'folo:77', 'folo:177']
    database.transaction(() => {
      for (let day = 0; day < 14; day++) {
        const at = new Date(Date.now() - day * DAY).toISOString()
        session.run(`walk-${day}`, at)
        for (let rank = 0; rank < 7 + ((day * 13) % 40); rank++) {
          const id = `walk-${rank}`
          result.run(`walk-${day}`, id, sources[rank % sources.length], id, at, at, rank)
        }
      }
    })()
    database
      .prepare(
        `INSERT INTO source_search_event(source, status, completed_at, result_count)
         VALUES ('arxiv', 'healthy', ?, 1234)`
      )
      .run(new Date(Date.now() - 2 * DAY).toISOString())
  } finally {
    database.close()
  }
}

/** Opens every row, and waits until its content was read. */
export async function openAllSources(page: Page): Promise<void> {
  const rows = page.locator('[data-source]')
  await expect(rows).toHaveCount(22)
  for (let index = 0; index < 22; index++) await rows.nth(index).locator('.tr-source-name').click()
  await expect(page.locator('[data-source] .tr-source-content')).toHaveCount(22)
}
