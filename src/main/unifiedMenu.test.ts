import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it, vi, type Mock } from 'vitest'
import { isAppCommand } from '../shared/ipc'
import { createUnifiedMenuTemplate, type UnifiedMenuView } from './unifiedMenu'
import { nextZoom } from './uiPreferences'

const entries = (menu: MenuItemConstructorOptions | undefined) =>
  (menu?.submenu ?? []) as MenuItemConstructorOptions[]
/** As the system does it: with the entry and its menu. */
const click = (item: MenuItemConstructorOptions) =>
  item.click?.({ menu: null } as never, undefined, undefined as never)

/** What the menu needs of the running interface. */
const view = (replaced: Partial<UnifiedMenuView> = {}): UnifiedMenuView => ({
  zoom: 1,
  changeZoom: () => 1,
  isFrozen: () => false,
  ...replaced
})

describe('menu of the unified interface', () => {
  it('has the Chinese menus in order', () => {
    expect(
      createUnifiedMenuTemplate(vi.fn(), true, view(), 'zh').map(({ label }) => label)
    ).toEqual(['TheRSS', '文件', '编辑', '显示', '论文', '窗口', '帮助'])
  })

  it.each([
    ['显示', '今日', 'CommandOrControl+1', 'show-today'],
    ['显示', '周报', 'CommandOrControl+2', 'show-weekly'],
    ['显示', '发现', 'CommandOrControl+3', 'show-discover'],
    ['显示', '资料库', 'CommandOrControl+4', 'show-saved'],
    ['显示', '统计', 'CommandOrControl+5', 'show-analytics'],
    ['编辑', '查找', 'CommandOrControl+F', 'open-local-search'],
    ['编辑', '撤销', 'CommandOrControl+Z', 'undo'],
    ['论文', '收藏或取消收藏', 'Shift+CommandOrControl+D', 'save-selected'],
    ['论文', '不感兴趣', 'CommandOrControl+Backspace', 'dismiss-selected'],
    ['论文', '分析', 'Shift+CommandOrControl+A', 'analyze-selected'],
    ['论文', '撤销收藏或不感兴趣', undefined, 'undo-triage'],
    ['TheRSS', '设置…', 'CommandOrControl+,', 'open-settings']
  ])('%s: %s sends its command once', (menu, label, accelerator, command) => {
    const send = vi.fn()
    const template = createUnifiedMenuTemplate(send, true, view(), 'zh')
    const item = entries(template.find((entry) => entry.label === menu)).find(
      (entry) => entry.label === label
    )!
    expect(item.accelerator).toBe(accelerator)
    click(item)
    expect(send).toHaveBeenCalledExactlyOnceWith(command)
  })

  it.each<[string, () => { webContents?: { undo: Mock } } | undefined]>([
    ['a window', () => ({ webContents: { undo: vi.fn() } })],
    ['no window', () => undefined],
    ['a window without a page', () => ({})]
  ])('undoes text first and then sends the command: %s', (_name, make) => {
    const order: string[] = []
    const window = make()
    window?.webContents?.undo.mockImplementation(() => order.push('text'))
    const template = createUnifiedMenuTemplate((name) => order.push(name), true, view(), 'zh')
    for (const item of template.flatMap(entries))
      if (['撤销', '查找', '不感兴趣', '撤销收藏或不感兴趣'].includes(item.label!))
        item.click?.(undefined as never, window as never, undefined as never)
    expect(order).toEqual([
      ...(window?.webContents ? ['text'] : []),
      'undo',
      'open-local-search',
      'dismiss-selected',
      'undo-triage'
    ])
  })

  it.each([
    ['实际大小', 'CommandOrControl+0', 'reset'],
    ['放大', 'CommandOrControl+Plus', 'in'],
    ['缩小', 'CommandOrControl+-', 'out']
  ])('%s changes the zoom that is saved, not the one of the system', (label, key, action) => {
    const changeZoom = vi.fn(() => 1)
    const items = createUnifiedMenuTemplate(vi.fn(), true, view({ changeZoom }), 'zh').flatMap(
      entries
    )
    const item = items.find((entry) => entry.label === label)!
    expect([item.role, item.accelerator]).toEqual([undefined, key])
    click(item)
    expect(changeZoom).toHaveBeenCalledExactlyOnceWith(action)
  })

  it('turns the step off at both ends, from the start and after every step (Q2)', () => {
    let zoom = 1
    const open = () => {
      const changeZoom = vi.fn((action: 'in' | 'out' | 'reset') => (zoom = nextZoom(zoom, action)))
      const items = createUnifiedMenuTemplate(vi.fn(), true, view({ zoom, changeZoom }), 'zh')
        .flatMap(entries)
        .map((item) => ({ enabled: true, ...item }))
      const menu = { getMenuItemById: (id: string) => items.find((item) => item.id === id) ?? null }
      const named = (label: string) => items.find((item) => item.label === label)!
      const press = (label: string) =>
        named(label).click!({ menu } as never, undefined, undefined as never)
      const state = () => [
        ...(['放大', '缩小', '实际大小'] as const).map((label) => named(label).enabled)
      ]
      return { press, state }
    }
    const { press, state } = open()
    expect(state()).toEqual([true, true, true])
    const seen: [number, ...boolean[]][] = []
    const step = (label: string) => {
      press(label)
      seen.push([zoom, ...state()])
    }
    for (let count = 0; count < 5; count++) step('放大')
    expect(seen.map(([value, isIn]) => [value, isIn])).toEqual([
      ...[1.1, 1.2, 1.3, 1.4].map((value) => [value, true]),
      [1.5, false]
    ])
    // The next start has the state of the saved value.
    expect(open().state()).toEqual([false, true, true])
    step('缩小')
    expect(seen.at(-1)).toEqual([1.4, true, true, true])
    step('实际大小')
    step('缩小')
    step('缩小')
    expect(seen.slice(-2)).toEqual([
      [0.9, true, true, true],
      [0.8, true, false, true]
    ])
    expect(open().state()).toEqual([true, false, true])
    step('实际大小')
    expect(seen.at(-1)).toEqual([1, true, true, true])
  })

  it('undoes no text in a window that is being left (Q1)', () => {
    const window = { webContents: { undo: vi.fn() } }
    const isFrozen = vi.fn(() => true)
    const send = vi.fn()
    const template = createUnifiedMenuTemplate(send, true, view({ isFrozen }), 'zh')
    const undo = template.flatMap(entries).find(({ label }) => label === '撤销')!
    undo.click!({} as never, window as never, undefined as never)
    expect(isFrozen).toHaveBeenCalledWith(window)
    expect(window.webContents.undo).not.toHaveBeenCalled()
    // Whoever sends the command drops it for the same window.
    expect(send).toHaveBeenCalledExactlyOnceWith('undo')
  })

  it('is the same menu in English, in sentence case (LA9)', () => {
    for (const isMac of [true, false]) {
      const [chinese, english] = (['zh', 'en'] as const).map((language) =>
        createUnifiedMenuTemplate(vi.fn(), isMac, view(), language)
      ) as [MenuItemConstructorOptions[], MenuItemConstructorOptions[]]
      const withoutLabel = ({
        label: _label,
        click,
        submenu: _submenu,
        ...rest
      }: object & {
        label?: string
        click?: unknown
        submenu?: unknown
      }) => ({ ...rest, clicks: Boolean(click) })
      expect(english.flatMap(entries).map(withoutLabel)).toEqual(
        chinese.flatMap(entries).map(withoutLabel)
      )
      expect(english.map(({ label }) => label)).toEqual([
        ...['TheRSS', 'File', 'Edit', 'View', 'Paper', 'Window', 'Help']
      ])
      const labels = english.flatMap(entries).flatMap(({ label }) => label ?? [])
      expect(labels).toHaveLength(chinese.flatMap(entries).filter(({ label }) => label).length)
      for (const label of labels)
        expect(label.replaceAll('TheRSS', 'x')).toMatch(/^[A-Zx][a-z -]*…?$/u)
      expect(labels).toEqual(
        expect.arrayContaining(['Save or remove from saved', 'Not interested', 'Settings…'])
      )
    }
  })

  it('uses every shortcut once and labels every entry in Chinese', () => {
    for (const isMac of [true, false]) {
      const items = createUnifiedMenuTemplate(vi.fn(), isMac, view(), 'zh').flatMap(entries)
      const shortcuts = items.flatMap(({ accelerator }) => accelerator ?? [])
      expect(new Set(shortcuts).size).toBe(shortcuts.length)
      for (const item of items)
        if (item.type !== 'separator') expect(item.label).toMatch(/\p{Script=Han}/u)
      // The system command would undo text only and would keep the key from the page.
      expect(items.some(({ role }) => role === 'undo')).toBe(false)
    }
  })

  it('sends these commands, each from one entry, and no other', () => {
    for (const isMac of [true, false]) {
      const sent: string[] = []
      const send = (command: string) => sent.push(command)
      for (const item of createUnifiedMenuTemplate(send, isMac, view(), 'zh').flatMap(entries))
        click(item)
      expect(sent.every(isAppCommand)).toBe(true)
      expect(sent).toEqual([
        'open-settings',
        'undo',
        'open-local-search',
        'show-today',
        'show-weekly',
        'show-discover',
        'show-saved',
        'show-analytics',
        'save-selected',
        'dismiss-selected',
        'analyze-selected',
        'undo-triage',
        'open-help'
      ])
    }
  })

  it('has exactly these entries', () => {
    const shape = createUnifiedMenuTemplate(vi.fn(), true, view(), 'zh').map((menu) => ({
      label: menu.label,
      items: entries(menu).map(
        ({ label, role, type, accelerator }) =>
          `${label ?? type}${role ? ` [${role}]` : ''}${accelerator ? ` ${String(accelerator)}` : ''}`
      )
    }))
    expect(shape).toMatchInlineSnapshot(`
      [
        {
          "items": [
            "关于 TheRSS [about]",
            "separator",
            "设置… CommandOrControl+,",
            "separator",
            "服务 [services]",
            "separator",
            "隐藏 TheRSS [hide]",
            "隐藏其他 [hideOthers]",
            "全部显示 [unhide]",
            "separator",
            "退出 TheRSS [quit]",
          ],
          "label": "TheRSS",
        },
        {
          "items": [
            "关闭窗口 [close] CommandOrControl+W",
          ],
          "label": "文件",
        },
        {
          "items": [
            "撤销 CommandOrControl+Z",
            "重做 [redo]",
            "separator",
            "剪切 [cut]",
            "拷贝 [copy]",
            "粘贴 [paste]",
            "全选 [selectAll]",
            "separator",
            "查找 CommandOrControl+F",
          ],
          "label": "编辑",
        },
        {
          "items": [
            "今日 CommandOrControl+1",
            "周报 CommandOrControl+2",
            "发现 CommandOrControl+3",
            "资料库 CommandOrControl+4",
            "统计 CommandOrControl+5",
            "separator",
            "实际大小 CommandOrControl+0",
            "放大 CommandOrControl+Plus",
            "缩小 CommandOrControl+-",
            "separator",
            "进入或退出全屏幕 [togglefullscreen]",
          ],
          "label": "显示",
        },
        {
          "items": [
            "收藏或取消收藏 Shift+CommandOrControl+D",
            "不感兴趣 CommandOrControl+Backspace",
            "分析 Shift+CommandOrControl+A",
            "separator",
            "撤销收藏或不感兴趣",
          ],
          "label": "论文",
        },
        {
          "items": [
            "最小化 [minimize]",
            "缩放 [zoom]",
            "前置全部窗口 [front]",
          ],
          "label": "窗口",
        },
        {
          "items": [
            "TheRSS 帮助",
          ],
          "label": "帮助",
        },
      ]
    `)
  })
})
