import {
  formatZhCoverage,
  formatZhFullDate,
  formatZhMonthDay
} from '../../../../../shared/readerDisplay'
import { LIBRARY_WORK_NOTES_MAX, type WorkVersion } from '../../../../../shared/library'
import { READER_NOTE_MAX_LENGTH } from '../../../../../shared/readerState'
import { clockTime } from '../clock'
import { itemCopy } from './common'
import { sourceName } from './sourceNames'

/** The texts of the tabs of a paper and of their menu entries. Step M3-4 owns this file. */

const count = (value: number): string => value.toLocaleString('en-US')

const retry = '重试'

const twoDigits = (value: number): string => String(value).padStart(2, '0')

/** The day of a time on the clock of this computer, or null for a text that is not a time. */
function localDate(time: Date): string | null {
  if (Number.isNaN(time.getTime())) return null
  return [time.getFullYear(), twoDigits(time.getMonth() + 1), twoDigits(time.getDate())].join('-')
}

/** Analyses are made on this computer, so their day is the local one, not that of the record. */
function localDay(value: string, now = new Date()): string {
  const time = new Date(value)
  const date = localDate(time)
  if (!date) return value
  return time.getFullYear() === now.getFullYear() ? formatZhMonthDay(date) : formatZhFullDate(date)
}

function localTime(value: string): string {
  const time = new Date(value)
  const date = localDate(time)
  if (!date) return value
  return `${formatZhFullDate(date)} ${clockTime(time)}`
}

export const detailCopy = {
  analysis: {
    paperName: '论文初步评估',
    otherName: '相关性初步评估',
    unnamed: '分析',
    /** No version of the work has an abstract, and arXiv can be asked for one. */
    noSummary: '这篇论文没有保存摘要，不能分析。可以向 arXiv 查询这一个编号。',
    /** The same for a work that arXiv cannot be asked about. */
    nothingToAnalyze: (isPaper: boolean) =>
      isPaper ? '这篇论文没有保存摘要，不能分析。' : '这条内容没有保存简介，不能分析。',
    /** The shown version has none, but another one of the same work has. */
    noSummaryHere: '这个版本没有保存摘要',
    showVersion: (name: string | null) => (name ? `查看 ${name}` : '查看另一个版本'),
    /** What one stored analysis was made from; only known kinds are named. */
    evidence: {
      abstract: '依据：只有论文摘要。',
      description: '依据：只有来源提供的简介。',
      /** The first prompt was used for both, and its version does not say for which. */
      either: '依据：只有论文摘要或来源提供的简介。',
      unknown: '无法核对依据。'
    },
    content: (isPaper: boolean) =>
      isPaper ? '分析内容：论文初步评估（只依据摘要）' : '分析内容：相关性初步评估（只依据简介）',
    runner: '分析方式',
    runnerOption: (name: string, reason: string) => `${name}（${reason}）`,
    noRunnerYet: '正在读取分析方式',
    start: '开始分析',
    cost: (isPaper: boolean) =>
      `会把${isPaper ? '这篇论文' : '这条内容'}的资料发送给所选工具，可能产生费用。`,
    running: '正在分析。可以离开这一页，完成后会保存结果。现在不能取消。',
    failed: '分析没有完成。请重试。',
    done: (title: string) => `分析已完成：${title}`,
    view: '查看',
    searching: '正在查找本机检索记录',
    searchFailed: '暂时无法确认这篇论文是否有本机检索记录。',
    ambiguous: '本机有多条记录对应这篇论文，无法确定使用哪一条。',
    localRecord: (number: string, title: string) => `使用本机记录 ${number}：${title}`,
    unchecked: '还没有确认本机记录，暂时不能分析。',
    checkingRecord: '正在核实本机记录',
    /** The row of the opened record is not of this work, and another version is. */
    notThisRecord: '不能分析这条记录，可以改用另一个版本。',
    unnamedSource: '无法确认这条内容的编号，因此不能重新分析。',
    libraryFailed: '资料库没有准备好，暂时不能分析。',
    saveFirst: '代码、文章等内容要先收藏，才能分析。',
    /** The text was removed after the page was read. */
    changed: '内容已改变，没有开始分析。请核对后再点一次。',
    notStarted: (isPaper: boolean) =>
      isPaper ? '这个版本没有保存摘要，没有开始分析。' : '这条内容没有保存简介，没有开始分析。',
    save: '收藏',
    runnerUnavailable: (name: string) =>
      `${name}现在不可用。请选择其他方式，或在“设置”的“分析”中检查。`,
    noRunner:
      '没有可用的分析方式。请在“设置”的“分析”中配置模型服务，或安装本机 Codex 或 Claude Code。',
    runnersFailed: '读不到分析方式。',
    history: '分析记录',
    loadingHistory: '正在读取分析记录',
    historyFailed: '读不到分析记录。',
    /** The library has the history, and without it only a single analysis can be proven. */
    onlyProven: '资料库没有准备好，因此只列出能核对的分析。',
    unread: '暂时读不到这次分析。',
    noHistory: '还没有分析记录。',
    onlyLatest: '无法确认这条内容的编号，因此只列出最近一次分析。',
    more: '显示更多',
    gone: '这次分析已不存在。',
    mismatch: '读到的分析不属于这条内容，因此不显示。',
    loadingText: '正在读取这次分析',
    marks: {
      current: '',
      stale: '已过期',
      source_missing: '来源缺失',
      legacy_unavailable: '旧格式',
      checking: '正在检查',
      failed: '无法检查',
      gone: '已不存在',
      mismatch: '不匹配'
    },
    explanations: {
      stale: '来源内容在分析之后有变化。可以重新分析。',
      source_missing: '本机已没有这次分析使用的来源记录。',
      legacy_unavailable: '这次分析使用旧格式，无法判断来源是否改变。',
      failed: '无法检查最近一次分析的来源是否改变。'
    },
    row: (name: string, version: string | null, date: string, runner: string) =>
      [name, version, date, runner].filter((part) => part !== null).join(' · '),
    provenance: '出处',
    provenanceNames: {
      runner: '执行方式',
      model: '模型',
      promptVersion: '提示词版本',
      sourceHash: '来源校验值',
      createdAt: '时间'
    },
    time: localTime,
    day: localDay,
    retry
  },
  /** What arXiv says about one number, only after a click. */
  info: {
    get: '取得论文信息',
    ask: '可以向 arXiv 查询这一个编号。',
    asking: '正在向 arXiv 查询',
    done: '已取得论文信息。',
    failures: {
      missing: 'arXiv 没有返回这个编号的论文。',
      limited: 'arXiv 暂时拒绝了请求。请稍后再试。',
      failed: '没有从 arXiv 取得这篇论文的信息。可以稍后重试。'
    },
    kept: '本机已有这篇论文的记录，但没有保存摘要。原记录没有改变。',
    /** What the stored record says of itself. An estimated time is left out. */
    recorded: (version: Pick<WorkVersion, 'source' | 'obtainedAt' | 'about'>) =>
      `来自 ${sourceName(version.source)}${version.about ? '' : `，${itemCopy.obtained(version)}`}`,
    retry
  },
  /** A newer result of a search that is on this computer, for a saved item. */
  update: {
    found: (time: string) => `有较新的检索结果（${localDay(time)}）`,
    entry: '用较新的检索结果更新收藏',
    unchecked: '无法检查',
    title: '更新收藏',
    explanation: '会替换收藏中保存的标题和摘要。已有的分析会保留，并可能显示“已过期”。',
    confirm: '更新',
    cancel: '取消',
    writing: '正在更新',
    done: (time: string) => `已更新为 ${localDay(time)}的检索结果`,
    conflict: '内容已经改变，没有更新。',
    unavailable: '这条收藏已不可用，没有更新。',
    failed: '没有更新。请重试。',
    unknown: '无法确认收藏是否已更新，请重新读取后核对。',
    reread: '重新读取',
    /** For the whole window, while the answer takes long. */
    paused: '正在更新收藏，暂时不能保存其他改动。'
  },
  relations: {
    noWork: '无法确认这条内容的编号，因此不能显示关联。',
    list: '关联',
    kinds: {
      project: '项目',
      paper: '论文',
      /** Code, an article or a dataset in the same project. */
      other: '内容',
      daily: '日报',
      weekly: '周报',
      'note-link': '笔记链接',
      tag: '标签'
    },
    detail: {
      dailyEdition: '在这一期入选',
      weeklyEdition: '周报推荐精读',
      source: '来源日报',
      recorded: '记录中写有这篇论文的编号',
      sameProject: (name: string) => `同属项目 ${name}`,
      project: '已加入这个项目',
      noteProject: '笔记中写有这个项目',
      'note-link': '笔记中写有这个链接',
      tag: '笔记中的标签'
    },
    /** A dismissed work is still related. */
    dismissed: (detail: string) => `${detail}，已忽略`,
    day: (date: string | null) => (date ? formatZhMonthDay(date) : '日期未知'),
    period: (start: string, end: string) => formatZhCoverage(start, end),
    /** The first word is the visible one; the rest is for a screen reader. */
    open: '打开',
    openPaper: (title: string) => `打开 ${title}`,
    openProject: (name: string) => `打开 项目 ${name}`,
    openDaily: (day: string) => `打开 ${day}日报`,
    openSource: (name: string) => `打开 ${name}，在浏览器中显示原文`,
    /** Nobody knows whether the paper has a local record. */
    openOriginal: '打开原文',
    openAnyway: (name: string) => `打开原文 ${name}`,
    localFailed: '读不到部分论文的本机记录。可以重试，或直接打开原文。',
    partial: '已忽略的内容没有读完，可能还有同项目的内容。',
    zoomIn: '放大',
    zoomOut: '缩小',
    more: (hidden: number) => `另有 ${hidden} 项，见下方列表`,
    limit: (nodes: number) => `最多列出 ${nodes} 项。`,
    boundary: '关联来自本机已有记录，不代表论文之间的引用关系。',
    empty: { heading: '还没有关联', text: '把论文加入项目后，会出现同项目的论文。' },
    loadingState: '正在读取阅读记录',
    stateFailed: '读不到阅读记录，因此不能显示项目关联。',
    loadingPaper: '正在读取论文的笔记',
    paperFailed: '这篇论文读取失败，因此不能显示笔记中的关联。',
    retry
  },
  notes: {
    noWork: '无法确认这条内容的编号，因此不能写摘记。',
    field: '摘记',
    placeholder: '写下判断、疑问或要核对的问题',
    categories: '分类',
    /** The same names as in `READER_NOTE_CATEGORIES`, which a saved note keeps in both languages. */
    categoryNames: { method: '方法', experiment: '实验', comparison: '对比', verify: '待核查' },
    localOnly: '只保存在本机',
    save: '保存',
    list: '已保存的摘记',
    edit: '编辑',
    remove: '删除',
    editField: '编辑摘记',
    saveEdit: '保存修改',
    saving: '正在保存，完成前请不要关闭窗口。',
    cancel: '取消',
    conflict: '原摘记已改变，修改尚未保存。',
    saveAsNew: '另存为新摘记',
    conflictFull: `原摘记已改变，修改尚未保存。已有 ${LIBRARY_WORK_NOTES_MAX} 条，不能另存。可以先移到待恢复，再删除一条其他摘记。`,
    setAside: '移到待恢复',
    restoreFull: `已有 ${LIBRARY_WORK_NOTES_MAX} 条，现在不能保存。可以先移到待恢复，再删除一条其他摘记。`,
    lost: '待恢复的摘记',
    lostReasons: { undo: '没有恢复的摘记', edit: '没有保存的修改' },
    restore: '恢复',
    discard: '丢弃',
    full: `每篇最多 ${LIBRARY_WORK_NOTES_MAX} 条摘记`,
    tooLong: (length: number) => `共 ${count(length)} 字，最多 ${count(READER_NOTE_MAX_LENGTH)} 字`,
    refused: (line: number) =>
      `第 ${line} 行有不能保存的字符，例如换页符。请删除或重新输入这一行。`,
    /** `saved` is the mark that is stored, `name` the name that the interface shows for it. */
    misread: (saved: string, name: string) =>
      `正文以“[${saved}] ”开头，保存后会显示为分类“${name}”。`,
    saveAsCategory: (name: string) => `按分类“${name}”保存`,
    loading: '正在读取阅读记录',
    failed: '读不到阅读记录，因此现在不能保存。',
    retry
  },
  reading: {
    openFirst: '请先打开这篇论文',
    /** The saved row stands for another paper now, or it is damaged. */
    otherRecord: '这条记录已经不存在或无法读取，因此不能分析或更新收藏。',
    plainText: '查看纯文本',
    dialog: '纯文本',
    copy: '复制',
    copied: '已复制',
    notCopied: '没有复制。请重试。',
    formats: { auto: '报告格式：自动', json: '报告格式：JSON', markdown: '报告格式：Markdown' }
  },
  plainText: {
    score: (score: number) => `评分 ${score} / 10`,
    edition: (isWeekly: boolean, date: string | null) =>
      `${isWeekly ? '周报' : '日报'} ${formatZhFullDate(date)}`,
    coverage: (start: string, end: string) =>
      `覆盖 ${formatZhCoverage(start, end, { year: true })}`,
    source: (date: string) => `来自 ${formatZhFullDate(date)}日报`,
    reason: '入选理由',
    noReason: '这一期没有提供入选理由。',
    note: '笔记',
    projects: '项目',
    noProjects: '还没有加入项目。',
    ownNotes: '摘记',
    noOwnNotes: '还没有摘记。',
    unknownState: '读不到阅读记录。'
  }
}
