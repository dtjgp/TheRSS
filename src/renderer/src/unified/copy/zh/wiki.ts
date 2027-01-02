import { localDateKey } from '../../../../../shared/date'
import type { DiscoveryItemKind } from '../../../../../shared/discovery'
import { formatZhMonthDay } from '../../../../../shared/readerDisplay'
import type { WikiMatch } from '../../app/wikiStatus'
import type { WikiReceipt, WikiStep, WikiWriteKind } from '../../wiki/wikiWrites'
import { clockTime } from '../clock'
import { messageCopy, wikiStatusCopy } from './common'

/** The texts of the wiki dialogs and of sharing. Step M2-5 owns this file. */
export const wikiCopy = {
  // The entries of the menus.
  openInObsidian: '在 Obsidian 中打开',
  share: '分享…',
  promote: '提升到知识库…',
  capture: '采集到知识库 Inbox…',
  openPaperFirst: '请先打开这篇论文',
  obsidianOff: 'Obsidian 跳转已关闭。请在“设置”的“连接”中打开。',
  /** Only the test package. Its main process refuses these writes on its own. */
  noWrites: '测试包不写入知识库',
  nothingToOpen: '没有可以打开的笔记或报告文件',
  notChecked: '还没有确认本机记录',
  localPaper: {
    none: '没有本机检索记录',
    pending: '正在查找',
    ambiguous: '无法确定本机记录',
    failed: '无法确认本机记录'
  },
  obsidianFailed: 'Obsidian 没有打开。请重试。',
  shareFailed: '没有打开分享菜单。请重试。',

  // The dialog.
  title: {
    promotion: '提升到知识库',
    inbox: '采集到知识库 Inbox'
  } satisfies Record<WikiWriteKind, string>,
  reading: '正在读取上次的结果',
  lastResult: '上次的结果',
  lastFailed: '读不到上次的结果。再次写入前，请先检查知识库。',
  checkFirst: '不能确认上次的结果。写入前请先检查知识库。',
  cost: '准备预览会下载全文，并运行本机 Codex，可能产生费用。这一步不写入知识库。',
  ending: '正在结束上一次准备',
  preparing: '正在准备预览',
  prepare: '准备预览',
  prepareNew: '准备新的预览',
  prepareAgain: '重新准备预览',
  retry: '重试',
  notPrepared: '没有准备好预览',
  reasons: {
    busy: messageCopy.undoBusy,
    unknown: messageCopy.recordUnknown,
    failed: '没有写入知识库。请重试。',
    changed: '这条内容的本机记录已改变。没有写入知识库。请关闭后重新打开，核对后再准备预览。'
  } satisfies Record<Extract<WikiStep, { name: 'not-prepared' }>['reason'], string>,
  previewHeading: '将写入知识库的内容',
  blockedHeading: '现在不能写入',
  expired: '预览已失效，不能写入。',
  cancel: '取消',
  close: '关闭',
  confirm: { promotion: '写入知识库…', inbox: '写入知识库…' },
  writing: '请在系统对话框中确认。写入完成前不能关闭。',
  canceled: '已取消，没有写入知识库。',

  // The preview.
  destination: '目标',
  destinations: {
    promotion: '知识库',
    inbox: '知识库的 Inbox'
  } satisfies Record<WikiWriteKind, string>,
  level: '等级',
  rationale: '选择原因',
  pdf: 'PDF',
  pdfSize: (pages: number, bytes: number) => `${pages} 页，${fileSize(bytes)}`,
  source: '来源',
  kind: '类型',
  address: '地址',
  intendedPaths: '将创建或修改的路径',
  evidence: '证据范围',
  expiresAt: '失效时间',
  technical: '技术详情',
  sourceHash: '来源校验值',
  contractHash: '规则校验值',
  pdfHash: 'PDF 校验值',
  previewId: '预览编号',

  // The result.
  noAnswer: '没有得到写入结果，不能确认是否写入文件。请先检查知识库。',
  rechecking: '正在重新检查',
  recheckUnchanged: '仍然没有得到写入结果。也可以关闭后重新打开查看。',
  previewPaths: '预览中的路径',
  createdPaths: '已创建',
  updatedPaths: '已修改',
  noPaths: '回执没有列出文件，不能确认写入了哪些内容。请先检查知识库。',
  audit: '审计记录',
  why: '原因',
  receiptId: '回执编号',
  completedAt: '完成时间',
  status: '收录状态'
}

export const itemKindNames: Readonly<Record<DiscoveryItemKind, string>> = {
  paper: '论文',
  repository: '代码仓库',
  article: '文章',
  model: '模型',
  dataset: '数据集',
  post: '帖子'
}

function fileSize(bytes: number): string {
  if (bytes < 1_000) return `${bytes} 字节`
  const [value, unit] = bytes < 1_000_000 ? [bytes / 1_000, 'KB'] : [bytes / 1_000_000, 'MB']
  return `${Number(value.toFixed(1))} ${unit}`
}

/** In the time zone of this computer, because the user compares it with the clock. */
export function localTime(time: string): string {
  const date = new Date(time)
  return `${formatZhMonthDay(localDateKey(date))} ${clockTime(date)}`
}

/** Only `completed` is a success; every status that is not known here is not one. */
export function receiptHeading(status: WikiReceipt['status'], _kind: WikiWriteKind): string {
  if (status === 'completed') return '已写入知识库'
  if (status === 'partial') return '写入没有全部完成'
  return status === 'skipped' ? wikiCopy.canceled : '没有完成写入'
}

/** The fixed sentences of the main process. Another sentence is shown as it is. */
const EVIDENCE: Readonly<Record<string, string>> = {
  'The note is based on a locally verified full-text PDF. Author-reported results are not reproduced results.':
    '笔记依据在本机核对过的全文 PDF。作者报告的结果没有经过复现。',
  'Inbox capture writes retrieved discovery metadata and summary only (unprocessed Inbox entry, not verified claims or code review).':
    '只写入检索得到的信息和简介，作为未处理的 Inbox 条目。内容没有核对，也没有审查代码。'
}

export const evidenceText = (sentence: string): string => EVIDENCE[sentence] ?? sentence

/**
 * The place of a paper in the wiki; a paper that was not asked for yet is being checked. `problem`
 * says why the wiki cannot be read.
 */
export function wikiMatchText(match: WikiMatch | undefined, problem: string): string {
  if (match === undefined || match === 'pending') return wikiStatusCopy.checkingDetail
  return match === 'failed' || match.status === 'unavailable'
    ? problem
    : wikiStatusCopy.detail(match)
}

/** The same in a row of a list, where a paper that the wiki does not have says nothing. */
export function wikiRowText(match: WikiMatch | undefined, problem: string): string {
  if (match === undefined) return ''
  if (match === 'pending') return wikiStatusCopy.checking
  return match === 'failed' || match.status === 'unavailable' ? problem : wikiStatusCopy.list(match)
}
