import type { LlmWikiDiagnosticCheck } from '../../../../../shared/llmWikiSettings'
import type { WikiDiagnostics } from '../../../../../shared/unifiedSettings'
import { FOLDER_VARIABLE } from '../constants'
import { localTime } from './wiki'

export const connectionsCopy = {
  obsidian: '允许从阅读报告跳转到 Obsidian',
  obsidianText: '已收录论文的笔记不受这个开关影响。',

  wiki: '知识库文件夹',
  unread: '现在读不到知识库文件夹。',
  retry: '重新读取',
  states: {
    unselected: '还没有选择知识库',
    unchecked: '已保存，还没有检查',
    ready: '可用',
    incomplete: '不完整',
    unavailable: '不可用'
  },
  origins: {
    env: `来自环境变量 ${FOLDER_VARIABLE}`,
    custom: '来自自己选择的文件夹',
    default: '来自默认位置'
  } satisfies Readonly<Record<WikiDiagnostics['origin'], string>>,
  defaultPlace: '默认位置',
  environment: `正在使用环境变量 ${FOLDER_VARIABLE} 指定的文件夹。删除这个变量并重新启动 TheRSS 后，才能在这里更改。`,
  choose: '选择',
  restore: '恢复默认位置',
  clear: '清除选择',
  recheck: '重新检查',
  checking: '正在检查',
  checks: '检查结果',
  checkedAt: (time: string): string => `检查于 ${localTime(time)}`,
  remedy: (text: string): string => `处理办法：${text}`,

  mcp: '本机工具查询（MCP）',
  mcpText: '其他本机工具可以通过 MCP 只读查询 TheRSS 保存的内容。这里只有说明，没有开关。',
  mcpTools: '可以使用的工具：',
  mcpFacts: [
    '查询结果不包含密钥。',
    'list_today_items 返回旧 Today 功能的数据，不是新的日报。',
    '默认读取已安装的 TheRSS 的数据库。',
    '设置方法在“帮助”中。'
  ]
}

interface CheckText {
  readonly text: string
  /** What the user can do about it. */
  readonly remedy: string | null
}

const RULES = 'AGENTS.md 和 _schema.md'
const FOLDERS = 'raw/paper_records 和 Literature/Paper_Notes'
const PASSED: Readonly<Record<string, string>> = {
  'vault-root': '知识库文件夹可以读取。',
  'required-files': `规则文件齐全：${RULES}。`,
  'paper-directories': `论文文件夹齐全：${FOLDERS}。`
}
const PROBLEMS: Readonly<Record<string, CheckText>> = {
  'vault-root': {
    text: '知识库文件夹不可用：它不存在、不能读取、不是文件夹，或者路径中有符号链接。',
    remedy: '选择实际的知识库文件夹，并检查它的访问权限。'
  },
  'required-files': {
    text: `规则文件缺少或不能读取：需要 ${RULES}。`,
    remedy: '选择包含这两个文件的知识库文件夹。TheRSS 不创建它们。'
  },
  'paper-directories': {
    text: `论文文件夹缺少或不能读取：需要 ${FOLDERS}。`,
    remedy: '在知识库中创建缺少的文件夹，或选择包含它们的知识库。TheRSS 不创建它们。'
  },
  'env-override': {
    text: `环境变量 ${FOLDER_VARIABLE} 正在使用，保存的文件夹现在没有效果。`,
    remedy: '要使用保存的文件夹，请删除这个变量并重新启动 TheRSS。'
  }
}
const UNKNOWN: CheckText = {
  text: '有一项检查没有通过，原因未知。',
  remedy: '检查这个文件夹，然后重新检查。'
}

/** The main process describes its checks in English, so only their identifiers are used. */
export function checkText(
  { id, status }: Pick<LlmWikiDiagnosticCheck, 'id' | 'status'>,
  origin: WikiDiagnostics['origin']
): CheckText {
  if (status === 'ok') return { text: PASSED[id] ?? '有一项检查已通过。', remedy: null }
  if (id === 'vault-root' && origin === 'env')
    return {
      text: PROBLEMS[id]!.text,
      remedy: `把环境变量 ${FOLDER_VARIABLE} 改为实际的知识库文件夹，或者删除它，然后重新启动 TheRSS。`
    }
  return PROBLEMS[id] ?? UNKNOWN
}
