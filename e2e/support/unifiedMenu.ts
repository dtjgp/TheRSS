import { expect, test, type ElectronApplication } from '@playwright/test'
import { withTrial, type OpenTrial } from './unifiedTrial'

/** Entries of the application menu, for the tests of commands and of undo. */

/** As the system does it: with the event and the window. */
export const menuCommand = async (application: ElectronApplication, label: string) => {
  const isUndo = await application.evaluate(({ BrowserWindow, Menu }, wanted) => {
    const items = Menu.getApplicationMenu()!.items.flatMap((item) => item.submenu?.items ?? [])
    const window = BrowserWindow.getAllWindows()[0]!
    const item = items.find(
      ({ label, accelerator }) => label === wanted || String(accelerator) === wanted
    )!
    item.click({}, window, window.webContents)
    return item.label === '撤销' || item.label === 'Undo'
  }, label)
  // Nothing says when the text undo is done, also when it changes nothing.
  if (isUndo) await new Promise((resolve) => setTimeout(resolve, 2 * TEXT_UNDO_DELAY))
}

/**
 * “撤销” undoes text and sends a command. The system does not promise which one the page gets
 * first, so these tests also run with a late text undo.
 */
const TEXT_UNDO_DELAY = 80
export function inBothOrders(title: string, run: (open: OpenTrial) => Promise<void>): void {
  test(title, () => withTrial(run))
  test(`${title}（命令先到）`, () =>
    withTrial(async (open) => {
      await open.application.evaluate(({ BrowserWindow }, delay) => {
        const { webContents } = BrowserWindow.getAllWindows()[0]!
        const undo = webContents.undo.bind(webContents)
        webContents.undo = () => void setTimeout(undo, delay)
      }, TEXT_UNDO_DELAY)
      const arrived = await open.page.evaluateHandle(() => {
        const list: string[] = []
        window.therss!.onAppCommand((command) => command === 'undo' && list.push('command'))
        const onText = ({ inputType }: InputEvent) =>
          inputType === 'historyUndo' && list.push('text')
        window.addEventListener('beforeinput', onText, true)
        return list
      })
      await run(open)
      const order = await arrived.jsonValue()
      expect(order[0]).toBe('command')
      expect(order).toContain('text')
    }))
}

/** What the entry “重做” of the menu does: a script cannot press an entry with a role. */
export const redo = (application: ElectronApplication) =>
  application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.redo())
