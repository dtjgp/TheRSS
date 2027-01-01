import type { BrowserWindow, MenuItemConstructorOptions } from 'electron'
import type { AppCommand } from '../shared/ipc'
import type { UiLanguage } from '../shared/unifiedSettings'
import { nextZoom, type ZoomAction } from './uiPreferences'

/** What the menu needs of the running interface. */
export interface UnifiedMenuView {
  /** When the menu is built. */
  readonly zoom: number
  /** Changes and saves the size, and returns the new one. */
  changeZoom(action: ZoomAction): number
  /** True while this window may not edit, because it is being left. */
  isFrozen(window: BrowserWindow): boolean
}

const CHINESE = {
  file: '文件',
  edit: '编辑',
  view: '显示',
  paper: '论文',
  window: '窗口',
  help: '帮助',

  about: '关于 TheRSS',
  settings: '设置…',
  services: '服务',
  hide: '隐藏 TheRSS',
  hideOthers: '隐藏其他',
  showAll: '全部显示',
  quit: '退出 TheRSS',

  closeWindow: '关闭窗口',

  undo: '撤销',
  redo: '重做',
  cut: '剪切',
  copy: '拷贝',
  paste: '粘贴',
  selectAll: '全选',
  find: '查找',

  today: '今日',
  weekly: '周报',
  discover: '发现',
  library: '资料库',
  statistics: '统计',
  actualSize: '实际大小',
  zoomIn: '放大',
  zoomOut: '缩小',
  fullScreen: '进入或退出全屏幕',

  save: '收藏或取消收藏',
  dismiss: '不感兴趣',
  analyze: '分析',
  undoTriage: '撤销收藏或不感兴趣',

  minimize: '最小化',
  zoomWindow: '缩放',
  allToFront: '前置全部窗口',

  openHelp: 'TheRSS 帮助'
}

/** In sentence case, as the whole interface. */
const ENGLISH: typeof CHINESE = {
  file: 'File',
  edit: 'Edit',
  view: 'View',
  paper: 'Paper',
  window: 'Window',
  help: 'Help',

  about: 'About TheRSS',
  settings: 'Settings…',
  services: 'Services',
  hide: 'Hide TheRSS',
  hideOthers: 'Hide others',
  showAll: 'Show all',
  quit: 'Quit TheRSS',

  closeWindow: 'Close window',

  undo: 'Undo',
  redo: 'Redo',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  selectAll: 'Select all',
  find: 'Find',

  today: 'Today',
  weekly: 'Weekly',
  discover: 'Discover',
  library: 'Library',
  statistics: 'Statistics',
  actualSize: 'Actual size',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fullScreen: 'Enter or leave full screen',

  save: 'Save or remove from saved',
  dismiss: 'Not interested',
  analyze: 'Analyze',
  undoTriage: 'Undo save or not interested',

  minimize: 'Minimize',
  zoomWindow: 'Zoom',
  allToFront: 'Bring all to front',

  openHelp: 'TheRSS help'
}

const canChange = (zoom: number, action: ZoomAction): boolean => nextZoom(zoom, action) !== zoom

/** The menu of the unified interface. */
export function createUnifiedMenuTemplate(
  send: (command: AppCommand) => void,
  isMac: boolean,
  view: UnifiedMenuView,
  language: UiLanguage
): MenuItemConstructorOptions[] {
  const words = language === 'en' ? ENGLISH : CHINESE
  const separator: MenuItemConstructorOptions = { type: 'separator' }
  const command = (
    label: string,
    name: AppCommand,
    accelerator?: string
  ): MenuItemConstructorOptions => ({
    label,
    ...(accelerator ? { accelerator } : {}),
    click: () => send(name)
  })
  /** Not a role of the system, which would change the size without saving it. */
  const zoom = (
    label: string,
    action: ZoomAction,
    accelerator: string
  ): MenuItemConstructorOptions => ({
    ...{ id: `zoom-${action}`, label, accelerator },
    enabled: action === 'reset' || canChange(view.zoom, action),
    click: ({ menu }) => {
      const next = view.changeZoom(action)
      for (const end of ['in', 'out'] as const) {
        const entry = menu?.getMenuItemById(`zoom-${end}`)
        if (entry) entry.enabled = canChange(next, end)
      }
    }
  })

  return [
    {
      label: 'TheRSS',
      submenu: [
        { role: 'about', label: words.about },
        separator,
        command(words.settings, 'open-settings', 'CommandOrControl+,'),
        separator,
        ...(isMac
          ? [
              { role: 'services' as const, label: words.services },
              separator,
              { role: 'hide' as const, label: words.hide },
              { role: 'hideOthers' as const, label: words.hideOthers },
              { role: 'unhide' as const, label: words.showAll },
              separator
            ]
          : []),
        { role: 'quit', label: words.quit }
      ]
    },
    {
      label: words.file,
      submenu: [
        {
          id: 'close-window',
          role: 'close',
          label: words.closeWindow,
          accelerator: 'CommandOrControl+W'
        }
      ]
    },
    {
      label: words.edit,
      submenu: [
        {
          ...command(words.undo, 'undo', 'CommandOrControl+Z'),
          // The window undoes text, and the page allows it only in the field with the focus. The
          // command is for the last action; the page ignores it in a text field.
          click: (_item, window) => {
            if (window && 'webContents' in window && !view.isFrozen(window as BrowserWindow))
              (window as BrowserWindow).webContents.undo()
            send('undo')
          }
        },
        { role: 'redo', label: words.redo },
        separator,
        { role: 'cut', label: words.cut },
        { role: 'copy', label: words.copy },
        { role: 'paste', label: words.paste },
        { role: 'selectAll', label: words.selectAll },
        separator,
        command(words.find, 'open-local-search', 'CommandOrControl+F')
      ]
    },
    {
      label: words.view,
      submenu: [
        command(words.today, 'show-today', 'CommandOrControl+1'),
        command(words.weekly, 'show-weekly', 'CommandOrControl+2'),
        command(words.discover, 'show-discover', 'CommandOrControl+3'),
        command(words.library, 'show-saved', 'CommandOrControl+4'),
        command(words.statistics, 'show-analytics', 'CommandOrControl+5'),
        separator,
        zoom(words.actualSize, 'reset', 'CommandOrControl+0'),
        zoom(words.zoomIn, 'in', 'CommandOrControl+Plus'),
        zoom(words.zoomOut, 'out', 'CommandOrControl+-'),
        separator,
        { role: 'togglefullscreen', label: words.fullScreen }
      ]
    },
    {
      label: words.paper,
      submenu: [
        command(words.save, 'save-selected', 'Shift+CommandOrControl+D'),
        command(words.dismiss, 'dismiss-selected', 'CommandOrControl+Backspace'),
        command(words.analyze, 'analyze-selected', 'Shift+CommandOrControl+A'),
        separator,
        command(words.undoTriage, 'undo-triage')
      ]
    },
    {
      label: words.window,
      submenu: [
        { role: 'minimize', label: words.minimize },
        { role: 'zoom', label: words.zoomWindow },
        ...(isMac ? [{ role: 'front' as const, label: words.allToFront }] : [])
      ]
    },
    {
      label: words.help,
      role: 'help',
      submenu: [command(words.openHelp, 'open-help')]
    }
  ]
}
