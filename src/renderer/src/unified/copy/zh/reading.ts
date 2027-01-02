import type { ReaderSettings } from '../../../../../shared/readerState'
import type { ReaderSourceOrigin } from '../../../../../shared/readerWorkspace'
import { FOLDER_VARIABLE } from '../constants'

export const readingSettingsCopy = {
  folder: '报告文件夹',
  noFolder: '还没有选择文件夹',
  states: {
    ready: '可用',
    unavailable: '不可用。文件夹可能已移动、改名或断开。',
    replaced: '同一位置现在是另一个文件夹。确认后才会读取。',
    disabled: '没有使用',
    unconfigured: '还没有选择文件夹'
  },
  origin: (origin: ReaderSourceOrigin): string | null => ORIGINS[origin],
  environment: `正在使用环境变量 ${FOLDER_VARIABLE} 指定的文件夹。在这里更改文件夹，现在没有效果。`,
  choose: '选择',
  change: '更改',
  recheck: '重新检查',
  confirm: '使用当前文件夹',
  stop: '停止使用',
  resume: '重新启用',
  failed: '现在读不到阅读设置。',
  retry: '重新读取',

  stopTitle: '停止使用报告文件夹？',
  stopText: '收藏、摘记和项目不会删除，报告文件夹不会改变。',
  stopLater: '以后可以在这里重新启用。',
  cancel: '取消',

  inherit: '使用知识库文件夹',
  inherited: '现在使用的就是“连接”中的知识库文件夹。',
  inheritText: '清除单独选择的文件夹，改用“连接”中的知识库文件夹。',
  noWiki: '还没有选择知识库',
  wikiLoading: '正在读取知识库文件夹',
  wikiUnread: '现在读不到知识库文件夹。',
  inheritNow: '改用知识库文件夹',

  switches: {
    daily: { name: '日报', text: '在“今日”中显示日报。' },
    weekly: { name: '周报', text: '在“周报”中显示周报。' },
    linkNotes: { name: '笔记关联', text: '关闭后，论文不显示完整笔记。' }
  } satisfies Readonly<Record<'daily' | 'weekly' | 'linkNotes', object>>,

  format: '报告格式',
  formatText: '对所有报告生效。',
  formats: {
    auto: '自动',
    json: '只用 JSON',
    markdown: '只用 Markdown'
  } satisfies Readonly<Record<ReaderSettings['format'], string>>,

  advanced: '高级：子文件夹',
  foldersText: '报告文件夹内的相对路径。空白表示自动。',
  folders: {
    dailyDir: '日报子文件夹',
    weeklyDir: '周报子文件夹',
    notesDir: '笔记子文件夹'
  },
  automatic: '自动',
  stored: (path: string | null): string => `已保存的是：${path ?? '自动'}`,
  invalidFolder: '请填写报告文件夹内的相对路径',
  save: '保存'
}

const ORIGINS: Readonly<Record<ReaderSourceOrigin, string | null>> = {
  env: `来自环境变量 ${FOLDER_VARIABLE}`,
  'reader-custom': '来自单独选择的文件夹',
  'wiki-custom': '来自知识库文件夹',
  disabled: null,
  unconfigured: null
}
