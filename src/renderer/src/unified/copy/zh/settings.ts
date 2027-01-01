import type { UiTheme } from '../../../../../shared/unifiedSettings'
import type { SettingsTabId } from '../settings'

/** The frame of the settings and the appearance page. The other pages have files of their own. */

export const SETTINGS_TAB_NAMES: Readonly<Record<SettingsTabId, string>> = {
  sources: '信息源',
  reading: '阅读资料',
  analysis: '分析',
  connections: '连接',
  appearance: '外观'
}

export const settingsCopy = {
  tabs: '设置分类',
  help: '帮助',
  loading: '正在读取设置',
  unreadable: '现在读不到设置。',
  retry: '重新读取'
}

/** What is said under a setting after the user changed it. */
export const settingStateCopy = {
  saving: '正在保存',
  waiting: '仍在等待',
  saved: '已保存',
  notSaved: '没有保存，请重试。',
  unknown: '不能确认是否已保存。这里显示的是现在已保存的设置。',
  rereading: '不能确认是否已保存。正在重新读取。',
  unread: '还没有确认。现在读不到已保存的设置。',
  reread: '重新读取',
  folderNotConfirmed: '没有确认。文件夹可能又改变了，请重新检查。'
}

export const appearanceCopy = {
  theme: '主题',
  themeText: '保存后立即生效。',
  themes: {
    system: '跟随系统',
    light: '浅色',
    dark: '深色'
  } satisfies Readonly<Record<UiTheme, string>>,
  language: '语言',
  languageText: '保存后立即生效，不需要重新启动。',
  zoom: '缩放',
  zoomText: '缩放在菜单“显示”中调整，重新启动后保留。'
}
