import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'

/**
 * For walks through the interface in both languages. The names are written here once more and are
 * not taken from the copy modules: a control is found only by the exact name that its language has.
 * Contract: M5_CONTRACT.md, LA6 to LA8.
 */

export type Language = 'zh' | 'en'
export const LANGUAGES = ['zh', 'en'] as const satisfies readonly Language[]
export const other = (language: Language): Language => (language === 'zh' ? 'en' : 'zh')

const zh = {
  document: 'zh-CN',
  pages: { today: '今日', weekly: '周报', discover: '发现', settings: '设置' },
  help: '帮助',
  navigation: '主导航',
  list: '论文列表',
  reader: '论文详情',
  dailyTitle: '12月20日',
  useFolder: '使用这个文件夹',
  chooseFolder: '选择报告文件夹',
  close: '关闭',
  undo: '撤销',
  retry: '重试',
  more: '更多',
  save: '收藏',
  saved: '已收藏',
  undone: '已撤销：已收藏',
  dismiss: '不感兴趣',
  chooseDate: '选择日期',
  showAll: '显示全部',
  noMatch: '没有符合条件的论文',
  joinProject: '加入项目',
  moreDates: '更多日期',
  filters: { direct: '直接相关', adjacent: '相邻', unread: '未读' },
  days: {
    broken: ['2026年12月19日', '文件读取失败'],
    nothing: ['2026年12月17日', '这一天没有入选论文'],
    noSource: ['2026年12月16日', '这一天没有取得论文公告'],
    partial: ['2026年12月15日', '这次扫描没有完成，结果可能不全。']
  },
  loadingDaily: '正在读取日报',
  dailyFailed: '读取失败',
  weekly: {
    showReason: '查看原因',
    previous: '上一期',
    partial: '这一期周报的部分内容没有完整读取或对应。'
  },
  weeklyDays: { nothing: '这一周没有推荐精读的论文', noSource: '这一期没有取得资料来源' },
  loadingWeekly: '正在读取周报',
  tabs: { reading: '阅读', relations: '关联', notes: '摘记', analysis: '分析' },
  plainText: '查看纯文本',
  relationsEmpty: '还没有关联',
  notes: {
    field: '摘记',
    category: '方法',
    save: '保存',
    edit: '编辑',
    editField: '编辑摘记',
    saveEdit: '保存修改',
    conflict: '原摘记已改变，修改尚未保存。',
    saveAsNew: '另存为新摘记',
    setAside: '移到待恢复',
    lost: '待恢复的摘记'
  },
  analysis: {
    runner: '分析方式',
    start: '开始分析',
    running: '正在分析。可以离开这一页，完成后会保存结果。现在不能取消。',
    failed: '分析没有完成。请重试。',
    view: '查看'
  },
  discover: {
    question: '研究问题',
    search: '检索',
    cancel: '取消',
    sources: /个来源$/u,
    sourceMenu: '选择来源',
    allSources: '全选',
    runner: /^计划：/u,
    runnerMenu: '选择生成计划的方式',
    provider: /^模型服务/u,
    notSearched: '请先输入研究问题。',
    planning: '正在生成检索计划',
    planFailed: '没有生成检索计划。问题和选择都已保留。',
    canceled: '已取消，没有产生新结果。',
    noMatch: '没有找到匹配的结果。',
    allFailed: '所有来源都没有完成。',
    unfinished: /个来源没有完成/u,
    results: /条结果$/u,
    details: '检索详情',
    type: '类型',
    repositories: '代码仓库',
    nothingLeft: '没有符合条件的结果'
  },
  search: {
    field: '搜索',
    tooShort: '输入至少 2 个字符',
    none: '本机没有匹配的记录。',
    failed: '搜索失败',
    pending: '正在搜索'
  },
  keyUnreadable: '读不到已保存的密钥。请在系统询问时允许，或在设置中重新输入。'
}
const en: typeof zh = {
  document: 'en',
  pages: { today: 'Today', weekly: 'Weekly', discover: 'Discover', settings: 'Settings' },
  help: 'Help',
  navigation: 'Main navigation',
  list: 'Paper list',
  reader: 'Paper details',
  dailyTitle: 'Dec 20',
  useFolder: 'Use this folder',
  chooseFolder: 'Choose a report folder',
  close: 'Close',
  undo: 'Undo',
  retry: 'Try again',
  more: 'More',
  save: 'Save',
  saved: 'Saved',
  undone: 'Undone: Saved',
  dismiss: 'Not interested',
  chooseDate: 'Choose a date',
  showAll: 'Show all',
  noMatch: 'No papers match the filter',
  joinProject: 'Add to project',
  moreDates: 'More dates',
  filters: { direct: 'Direct', adjacent: 'Adjacent', unread: 'Unread' },
  days: {
    broken: ['Dec 19, 2026', 'Can’t read the file'],
    nothing: ['Dec 17, 2026', 'No papers were selected on this day'],
    noSource: ['Dec 16, 2026', 'No paper announcements were retrieved for this day'],
    partial: ['Dec 15, 2026', 'This scan did not finish. Some results may be missing.']
  },
  loadingDaily: 'Loading the daily report',
  dailyFailed: 'Can’t load the report',
  weekly: {
    showReason: 'Show reason',
    previous: 'Previous report',
    partial: 'Parts of this weekly report could not be read or matched.'
  },
  weeklyDays: {
    nothing: 'No papers were recommended this week',
    noSource: 'No sources were retrieved for this report'
  },
  loadingWeekly: 'Loading the weekly report',
  tabs: { reading: 'Reading', relations: 'Related', notes: 'Notes', analysis: 'Analysis' },
  plainText: 'View plain text',
  relationsEmpty: 'Nothing related yet',
  notes: {
    field: 'Note',
    category: 'Method',
    save: 'Save',
    edit: 'Edit',
    editField: 'Edit note',
    saveEdit: 'Save changes',
    conflict: 'The original note has changed. Your changes are not saved yet.',
    saveAsNew: 'Save as new note',
    setAside: 'Move to notes to restore',
    lost: 'Notes to restore'
  },
  analysis: {
    runner: 'Analysis method',
    start: 'Start analysis',
    running:
      'Analyzing. You can leave this page; the result is saved when it’s done. It can’t be canceled now.',
    failed: 'The analysis did not finish. Try again.',
    view: 'View'
  },
  discover: {
    question: 'Research question',
    search: 'Search',
    cancel: 'Cancel',
    sources: /\d sources?$/u,
    sourceMenu: 'Choose sources',
    allSources: 'Select all',
    runner: /^Plan: /u,
    runnerMenu: 'Choose how to make the plan',
    provider: /^Model service/u,
    notSearched: 'Enter a research question first.',
    planning: 'Making the search plan',
    planFailed: 'No search plan was made. Your question and choices are kept.',
    canceled: 'Canceled. There are no new results.',
    noMatch: 'No matching results.',
    allFailed: 'None of the sources finished.',
    unfinished: /did not finish/u,
    results: /^\d+ results?$/u,
    details: 'Search details',
    type: 'Type',
    repositories: 'Repositories',
    nothingLeft: 'No results match the filters'
  },
  search: {
    field: 'Search',
    tooShort: 'Enter at least 2 characters',
    none: 'No matching records on this Mac.',
    failed: 'The search failed',
    pending: 'Searching'
  },
  keyUnreadable:
    'Can’t read the saved key. Allow access when the system asks, or enter the key again in the settings.'
}
export const NAMES: Readonly<Record<Language, typeof zh>> = { zh, en }

/** Opens a page of the navigation. The number of unread papers can follow its name. */
export const openPage = (page: Page, language: Language, name: keyof typeof zh.pages) =>
  page
    .getByRole('navigation', { name: NAMES[language].navigation })
    .getByRole('button', { name: new RegExp(`^${NAMES[language].pages[name]}(?:[，,]|$)`, 'u') })
    .click()

const APPEARANCE = { zh: '外观', en: 'Appearance' } as const
/** The control names both languages, so that a person who cannot read the page finds it. */
export const languageChoice = (page: Page, name = /^(?:语言|Language)$/u) =>
  page.getByRole('combobox', { name })

export async function openAppearance(page: Page, language: Language): Promise<void> {
  await page.getByRole('button', { name: NAMES[language].pages.settings, exact: true }).click()
  await page.getByRole('tab', { name: APPEARANCE[language], exact: true }).click()
}

const expectDocument = (page: Page, language: Language) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.lang))
    .toBe(NAMES[language].document)

/** Changes the language as a person does, in the settings and without a new start. */
export async function switchLanguage(page: Page, to: Language): Promise<void> {
  await openAppearance(page, other(to))
  await languageChoice(page).selectOption(to)
  await expectDocument(page, to)
}

/** The quick way before a walk: saves the language and loads the page again. */
export async function beginIn(page: Page, language: Language): Promise<void> {
  const answer = await page.evaluate(
    (value) => window.therss!.unified!.savePreference({ language: value }),
    language
  )
  expect(answer).toMatchObject({ status: 'saved' })
  await page.reload()
  await expectDocument(page, language)
}

// ---- The scan -----------------------------------------------------------------------------------

/** What a person reads or hears, and where it is. */
interface Read {
  readonly place: string
  readonly text: string
}

/**
 * Texts that are content and not the interface, at one kind of place only. A text counts when it is
 * one of these as a whole. Everything else of the same node is checked: other words, attributes and
 * the same text at another place. So no node is left out, only texts that are known.
 */
export interface OwnTexts {
  readonly at: string
  readonly is: readonly (string | RegExp)[]
}
/** A folder of this Mac, and a file in the knowledge base. The words that can stand there do not fit. */
export const FOLDER_PATH = /^~?(?:\/[^\s/]+)+$/u
export const FILE_PATH = /^(?:[^/]+\/)+[^/]+\.(?:md|json|pdf)$/u
/** What was read aloud. A message is said once, in the language of its arrival. */
export const spokenIn = async (page: Page): Promise<OwnTexts> => {
  const at = '.tr-messages [aria-live="polite"]'
  return { at, is: (await page.locator(at).allTextContents()).map(plain).filter(Boolean) }
}

/** The names of the languages are always in their own one. */
const LANGUAGE_NAMES: readonly OwnTexts[] = [
  { at: 'option[lang="zh-CN"]', is: ['中文'] },
  { at: 'option[lang="en"]', is: ['English'] }
]
/** What a person operates. There only a known text is content, and no pattern such as a path. */
const CONTROLS = [
  ...['button', 'a', 'input', 'textarea', 'select', 'summary', '[contenteditable]'],
  ...['button', 'link', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'tab', 'option'].map(
    (role) => `[role="${role}"]`
  ),
  ...['checkbox', 'radio', 'switch', 'textbox', 'searchbox', 'combobox', 'slider'].map(
    (role) => `[role="${role}"]`
  )
].join(', ')
const ATTRIBUTES = new Set([
  ...['aria-label', 'aria-description', 'aria-valuetext', 'aria-roledescription'],
  ...['aria-placeholder', 'placeholder', 'title', 'alt']
])

const plain = (text: unknown): string =>
  String(text ?? '')
    .replace(/\s+/gu, ' ')
    .trim()

/** The parts of a node of the DOM domain that are used here. */
interface DomNode {
  readonly nodeId: number
  readonly backendNodeId: number
  readonly nodeType: number
  readonly localName: string
  readonly nodeValue: string
  readonly attributes?: readonly string[]
  readonly children?: readonly DomNode[]
  /** The inside of a field, where its value stands as a text. */
  readonly shadowRoots?: readonly DomNode[]
}
const TEXT_NODE = 3
const attributesOf = ({ attributes = [] }: DomNode): ReadonlyMap<string, string> =>
  new Map(
    attributes.flatMap((name, index) => (index % 2 ? [] : [[name, attributes[index + 1] ?? '']]))
  )

/** The element and its first class. A value has `=` and the place of its field. */
function placeOf(node: DomNode, parent: string): string {
  if (!node.localName || parent.endsWith('=')) return parent
  const [first] = (attributesOf(node).get('class') ?? '').split(' ')
  const isField = node.localName === 'input' || node.localName === 'textarea'
  return `${node.localName}${first ? `.${first}` : ''}${isField ? '=' : ''}`
}

/** The one judgement, for the document and for the accessibility tree. */
const isOwn = (text: string, own: readonly OwnTexts[], isInControl: boolean): boolean =>
  own.some(({ is }) =>
    is.some((one) => (typeof one === 'string' ? one === text : !isInControl && one.test(text)))
  )

/**
 * The texts and attributes of the document that are checked, and for every node the content in it
 * and in the nodes that name or describe it: the accessibility tree makes the name of a button, its
 * description and the value of a list out of these texts.
 */
function readDocument(
  root: DomNode,
  ownAt: ReadonlyMap<number, readonly OwnTexts[]>,
  controls: ReadonlySet<number>
): {
  readonly texts: readonly Read[]
  readonly contentOf: (backendNodeId: number) => readonly string[]
} {
  const texts: Read[] = []
  const content = new Map<number, readonly string[]>()
  const byId = new Map<string, number>()
  const references = new Map<number, readonly string[]>()
  const visit = (
    node: DomNode,
    place: string,
    own: readonly OwnTexts[],
    isInControl: boolean
  ): readonly string[] => {
    const note = (kind: string, text: string) => text && texts.push({ place: place + kind, text })
    if (node.nodeType === TEXT_NODE) {
      const text = plain(node.nodeValue)
      if (!text || !isOwn(text, own, isInControl)) {
        note('', text)
        return []
      }
      content.set(node.backendNodeId, [text])
      return [text]
    }
    const attributes = attributesOf(node)
    // The value of a field is a text inside it. Nobody can read a password.
    const hasValue =
      /^(?:input|textarea)$/u.test(node.localName) && attributes.get('type') !== 'password'
    for (const [name, value] of attributes) if (ATTRIBUTES.has(name)) note(`@${name}`, plain(value))
    const children = [...(node.children ?? []), ...(hasValue ? (node.shadowRoots ?? []) : [])]
    const inside = children
      .filter(
        (child) =>
          !/^(?:script|style)$/u.test(child.localName) &&
          // It is already here as an attribute.
          attributesOf(child).get('id') !== 'placeholder'
      )
      .flatMap((child) =>
        visit(
          child,
          placeOf(child, place),
          [...own, ...(ownAt.get(child.nodeId) ?? [])],
          isInControl || controls.has(child.nodeId)
        )
      )
    content.set(node.backendNodeId, inside)
    byId.set(attributes.get('id') ?? '', node.backendNodeId)
    const names = ['aria-labelledby', 'aria-describedby'].map((name) => attributes.get(name) ?? '')
    references.set(node.backendNodeId, names.join(' ').split(' ').filter(Boolean))
    return inside
  }
  visit(root, '', [], false)
  const contentOf = (id: number): readonly string[] => [
    ...(content.get(id) ?? []),
    ...(references.get(id) ?? []).flatMap((other) => content.get(byId.get(other) ?? -1) ?? [])
  ]
  return { texts, contentOf }
}

/** Every text of the page, also of the pages that are open behind this one. */
async function readPage(page: Page, own: readonly OwnTexts[]): Promise<readonly Read[]> {
  const session = await page.context().newCDPSession(page)
  try {
    // The tree first: a new field has its value as a text inside it only after a layout.
    const { nodes } = await session.send('Accessibility.getFullAXTree')
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true })
    const find = async (selector: string): Promise<readonly number[]> =>
      (await session.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector })).nodeIds
    const ownAt = new Map<number, OwnTexts[]>()
    for (const one of [...LANGUAGE_NAMES, ...own])
      for (const id of await find(one.at)) ownAt.set(id, [...(ownAt.get(id) ?? []), one])
    const { texts, contentOf } = readDocument(root, ownAt, new Set(await find(CONTROLS)))
    const heard = nodes.flatMap(({ ignored, role, name, description, value, backendDOMNodeId }) => {
      // A box is one line of a text that is already here as a whole.
      if (ignored || role?.value === 'InlineTextBox') return []
      const known = [...contentOf(backendDOMNodeId ?? -1)].sort(
        (one, two) => two.length - one.length
      )
      const rest = (text: string): string =>
        known.reduce((left, part) => left.replace(part, ''), text).trim()
      return [name, description, value]
        .map((one) => rest(plain(one?.value)))
        .filter(Boolean)
        .map((text) => ({ place: `tree ${role?.value}`, text }))
    })
    return [...texts, ...heard]
  } finally {
    await session.detach()
  }
}

const HAN = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u

/** Names in every language: Z1 of `copy/chinese.test.ts`, and the sources by their own names. */
const CATALOG = JSON.parse(
  readFileSync(join(process.cwd(), 'src/shared/sourceCatalogData.json'), 'utf8')
) as readonly { readonly name: string }[]
const FIXED_NAMES = [
  ...['TheRSS', 'Obsidian', 'arXiv', 'GitHub', 'Hugging Face', 'OpenAI', 'Anthropic', 'Mac'],
  ...['Codex', 'Claude Code', 'MCP', 'AI', '6G', 'PDF', 'JSON', 'Markdown', 'KB', 'MB'],
  'Inbox',
  // Words of the Chinese descriptions in the catalog.
  ...['Folo 1543', 'LLM', 'GPU', 'CPU', '5G'],
  ...CATALOG.map(({ name }) => name)
].sort((one, two) => two.length - one.length)
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
const FIXED = new RegExp(
  FIXED_NAMES.map((name) => `(?<![A-Za-z])${escaped(name)}(?![A-Za-z])`).join('|'),
  'gu'
)
/** What a person types or finds on this Mac exactly so: files, folders, commands and tools. */
const TECHNICAL = new RegExp(
  [
    ...['THERSS_LLM_WIKI_PATH', 'AGENTS\\.md', '_schema\\.md', '\\bhttps?\\b'],
    ...['raw/paper_records', 'Literature/Paper_Notes', '~/Library/Application Support/therss'],
    ...['list_today_items', 'get_item', 'get_analysis_context', 'npm run build:mcp'],
    // The version of a paper or of an analysis.
    '(?<![A-Za-z])v\\d+\\b',
    ...['(?:codex|claude) mcp add [a-z -]*therss -- node', '/out/mcp/stdio\\.js']
  ].join('|'),
  'gu'
)
/** The page of the old interface, only where a sentence tells about its old records. */
const OLD_TODAY = /(?<=旧版?[ “]?)Today(?=[ ”]?(?:功能|的数据))/gu
const hasEnglish = (text: string): boolean =>
  /[A-Za-z]/u.test(
    text
      .replace(/https?:\/\/\S+/gu, '')
      .replace(/⌘ ?[A-Z]/gu, '')
      .replace(TECHNICAL, '')
      .replace(OLD_TODAY, '')
      .replace(FIXED, '')
  )

export interface Scan {
  /** Notes every text of the other language that is there now. */
  readonly look: (state: string) => Promise<void>
  /** Fails with all of them, so that one run names every place. */
  readonly finish: () => void
}

/**
 * Looks for the other language. The content of a walk is of one language only: Latin letters in
 * English, Chinese ones in Chinese. `own` are the few texts of it that cannot be, for example a
 * category of arXiv, each at its place.
 */
export function scanOf(page: Page, language: Language, own: readonly OwnTexts[] = []): Scan {
  const found = new Map<string, string>()
  let looks = 0
  const isForeign = (text: string): boolean =>
    language === 'en' ? HAN.test(text) : hasEnglish(text)
  return {
    look: async (state) => {
      const texts = await readPage(page, own)
      // A page without texts would pass every look.
      expect(texts.length, state).toBeGreaterThan(20)
      looks += 1
      for (const { place, text } of texts)
        if (isForeign(text) && !found.has(`${place}: ${text}`))
          found.set(`${place}: ${text}`, state)
    },
    finish: () => {
      expect(looks).toBeGreaterThan(0)
      expect([...found].map(([text, state]) => `[${state}] ${text.slice(0, 160)}`)).toEqual([])
    }
  }
}
