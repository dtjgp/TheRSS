import type { LibraryListRequest } from '../../../../../shared/library'
import type { LibraryTab } from '../library'
import { PAGE_NAMES } from './common'

/** The texts of the library page and of the list that the project pages share with it. */
export const workListCopy = {
  title: PAGE_NAMES.library,
  list: '资料库列表',
  works: '内容',
  loading: '正在读取资料库',
  /** Without a number while the total is unknown. */
  shown: (count: number, total: number): string => `已显示 ${count} / ${total}`,
  all: (total: number): string => `共 ${total} 条`,
  more: (count: number): string => `再显示 ${count} 条`,
  moreFailed: '没有读取完。',
  retry: '重试',
  /** The rows stay on screen, but the list could not be read again after something had changed. */
  stale: '列表可能已改变',
  /** After a change of the filters. The reader stays open, but its row is not known. */
  notLocated: '没有读完列表，还没找到正在读的这一篇。',
  tabs: '资料库标签',
  filters: '筛选',
  type: '类型',
  wiki: '知识库',
  noMatch: '没有符合筛选的内容',
  clearFilters: '清除筛选'
}

/** In the order of the tabs. */
export const TAB_NAMES: Readonly<Record<LibraryTab, string>> = {
  queued: '待读',
  saved: '收藏',
  analyzed: '已分析',
  dismissed: '已忽略'
}
export const TYPE_NAMES: Readonly<Record<LibraryListRequest['type'], string>> = {
  all: '全部',
  paper: '论文',
  code: '代码与模型',
  article: '文章'
}
/** Only a checked record counts as recorded. */
export const WIKI_NAMES: Readonly<Record<LibraryListRequest['wiki'], string>> = {
  all: '全部',
  recorded: '已收录',
  other: '未收录或未确认'
}

const EMPTY = '这里还没有内容'

/** The empty state of each tab. */
export const emptyCopy: Readonly<
  Record<LibraryTab, { readonly heading: string; readonly text: string }>
> = {
  queued: { heading: EMPTY, text: '在论文上点时钟图标，就会加入待读。' },
  saved: { heading: EMPTY, text: '在论文上点星标，就会出现在这里。' },
  analyzed: { heading: EMPTY, text: '打开论文，在“分析”里开始第一次分析。' },
  dismissed: { heading: EMPTY, text: '标记为不感兴趣的内容会放在这里，可以随时恢复。' }
}
