import { problemText, reasonText, type ProblemWords, type ReasonWords } from '../reasonPatterns'

const DATE_KINDS = { Published: '发布', Updated: '更新' } as const

const REASONS: ReasonWords = {
  title: (term) => `标题包含“${term}”`,
  summary: (term) => `摘要包含“${term}”`,
  category: (category) => `arXiv 分类 ${category}`,
  topic: (topic) => `GitHub 主题 ${topic}`,
  language: (language) => `主要语言 ${language}`,
  coversAll: (total) => `涵盖全部 ${total} 项检索条件`,
  covers: (matched, total) => `涵盖 ${total} 项检索条件中的 ${matched} 项`,
  partial: (matched, total) => `部分匹配：涵盖 ${total} 项检索条件中的 ${matched} 项`,
  today: (kind) => `检索前 24 小时内${DATE_KINDS[kind]}`,
  daysAgo: (kind, days) => `检索前 ${days} 天${DATE_KINDS[kind]}`,
  stars: (count) => `${count} 个 GitHub 星标`,
  downloads: (count) => `${count} 次下载`,
  likes: (count) => `${count} 次点赞`,
  excluded: (term) => `包含排除词：${term}`
}

/** The text of one reason. A sentence that is not known is returned unchanged. */
export const matchReasonText = (reason: string): string => reasonText(reason, REASONS)
export const matchReasonsText = (reasons: readonly string[]): string =>
  reasons.map(matchReasonText).join('，')

const PROBLEMS: ProblemWords = {
  allRejected: (count) => `${count} 条内容都不完整，没有采用`,
  omitted: (count) => `${count} 条内容不完整，没有采用`,
  unchanged: (count) => `${count} 条本机记录没有更新`,
  join: (parts) => parts.join('；'),
  tooMany: '请求太多，来源暂时限制了访问',
  refused: '来源拒绝了访问',
  gone: '来源的地址已失效',
  down: '来源的服务暂时不可用',
  noReply: '来源没有正常回复',
  late: '来源没有及时回复',
  moved: '来源转到了其他地址，没有读取',
  tooLarge: '内容过大，没有读取',
  offline: '连接不上来源',
  badContent: '来源的内容格式不对',
  badToken: '令牌的格式不对，没有发出请求',
  unknown: '原因未知'
}

/** Why a source failed or did so in part. The sentences of the services are English. */
export const sourceProblemText = (written: string | null): string => problemText(written, PROBLEMS)
