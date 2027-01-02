import type { LeaveAnswer, UiLanguage } from '../shared/unifiedSettings'

export interface Question {
  readonly title: string
  readonly message: string
  readonly detail: string
  /** The safe answer first. */
  readonly buttons: readonly [string, string]
}

/** The words of the main process. The language can change, so they are read when a window opens. */
export interface SystemTexts {
  readonly confirmPromotion: Question
  readonly confirmInboxCapture: Question
  readonly chooseWikiFolder: string
  readonly chooseReportFolder: string
}

const CHINESE: SystemTexts = {
  confirmPromotion: {
    title: '确认写入知识库',
    message: '把预览中的论文内容写入本机知识库？',
    detail: 'TheRSS 会按预览写入核对过的 PDF、论文记录、分析笔记、反向链接、索引、日志和审计记录。',
    buttons: ['取消', '写入知识库']
  },
  confirmInboxCapture: {
    title: '确认写入知识库的 Inbox',
    message: '把预览中的条目信息写入本机知识库的 Inbox？',
    detail:
      'TheRSS 会按预览新建一条未处理的 Inbox 笔记，在 log.md 末尾加一条记录，并写入审计记录。',
    buttons: ['取消', '写入知识库']
  },
  chooseWikiFolder: '选择知识库文件夹',
  chooseReportFolder: '选择报告文件夹'
}

const ENGLISH: SystemTexts = {
  confirmPromotion: {
    title: 'Add to knowledge base',
    message: 'Add the paper in the preview to the knowledge base on this Mac?',
    detail:
      'TheRSS writes what the preview shows: the checked PDF, the paper record, the analysis note, backlinks, indexes, the log and the audit record.',
    buttons: ['Cancel', 'Add to knowledge base']
  },
  confirmInboxCapture: {
    title: 'Capture to Inbox',
    message: 'Capture the item in the preview to the Inbox of the knowledge base on this Mac?',
    detail:
      'TheRSS writes what the preview shows: a new unprocessed Inbox note, one line at the end of log.md and the audit record.',
    buttons: ['Cancel', 'Capture to Inbox']
  },
  chooseWikiFolder: 'Choose the knowledge base folder',
  chooseReportFolder: 'Choose the report folder'
}

export const systemTexts = (language: UiLanguage): SystemTexts =>
  language === 'en' ? ENGLISH : CHINESE

const LEAVE = {
  zh: {
    title: '有内容还没有保存',
    notes: '摘记',
    settings: '设置中的修改',
    saving: '还没有完成的保存或分析',
    explanation: '没有提交的内容会丢失。已经提交的保存不会撤销，已经确认的知识库写入会继续完成。',
    back: '返回',
    close: '不保存并关闭',
    quit: '不保存并退出'
  },
  en: {
    title: 'Something is not saved yet',
    notes: 'Notes',
    settings: 'Changes to the settings',
    saving: 'A save or an analysis that is not finished',
    explanation:
      'What you have not submitted is lost. Saves that were sent are not undone, and confirmed writes to the knowledge base are completed.',
    back: 'Go back',
    close: 'Close without saving',
    quit: 'Quit without saving'
  }
} satisfies Readonly<Record<UiLanguage, Readonly<Record<string, string>>>>

/** Before a window is left. It names kinds, never numbers. */
export function leaveQuestion(
  kind: 'close' | 'quit',
  { notes, settings, saving }: Omit<LeaveAnswer, 'requestId'>,
  language: UiLanguage
): Question {
  const words = LEAVE[language]
  const lines = [
    ...(notes ? [words.notes] : []),
    ...(settings ? [words.settings] : []),
    ...(saving ? [words.saving] : [])
  ]
  return {
    title: words.title,
    // macOS shows the message as the heading and leaves the title out.
    message: words.title,
    detail: [...lines, '', words.explanation].join('\n'),
    buttons: [words.back, words[kind]]
  }
}

/** What an isolated trial says in place of an action that leaves it. */
export interface TrialTexts {
  readonly title: string
  readonly notOpened: string
  readonly shared: (title: string, url: string) => string
}
const TRIAL: Readonly<Record<UiLanguage, TrialTexts>> = {
  zh: {
    title: 'TheRSS 试用',
    notOpened: '试用中不打开外部内容',
    shared: (title, url) => `分享：${title}\n${url}`
  },
  en: {
    title: 'TheRSS trial',
    notOpened: 'The trial opens nothing outside TheRSS',
    shared: (title, url) => `Share: ${title}\n${url}`
  }
}
export const trialTexts = (language: UiLanguage): TrialTexts => TRIAL[language]
