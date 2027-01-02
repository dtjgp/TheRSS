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
  if (!isUndo) return
  // Only with `inBothOrders`: the late text undo is sent after the page has the command.
  await application.evaluate(() => (globalThis as LateUndo).therssLateUndo)
  // Nothing says when the text undo is done, also when it changes nothing.
  await new Promise((resolve) => setTimeout(resolve, TEXT_UNDO_MS))
}

/**
 * “撤销” undoes text and sends a command. The system does not promise which one the page gets
 * first, so these tests also run with a text undo that waits until the page has the command.
 */
const TEXT_UNDO_MS = 160
interface LateUndo {
  therssLateUndo?: Promise<void>
}
interface SeenCommands {
  therssUndoCommand?: () => Promise<void>
}
export function inBothOrders(title: string, run: (open: OpenTrial) => Promise<void>): void {
  test(title, () => withTrial(run))
  test(`${title}（命令先到）`, () =>
    withTrial(async (open) => {
      const arrived = await open.page.evaluateHandle(() => {
        const list: string[] = []
        // One command for each text undo, also when it arrives before somebody waits for it.
        let unused = 0
        let waiting: (() => void)[] = []
        const give = () => {
          while (unused > 0 && waiting.length > 0) {
            unused -= 1
            waiting.shift()!()
          }
        }
        ;(window as SeenCommands).therssUndoCommand = () =>
          new Promise((done) => {
            waiting = [...waiting, done]
            give()
          })
        window.therss!.onAppCommand((command) => {
          if (command !== 'undo') return
          list.push('command')
          unused += 1
          give()
        })
        const onText = ({ inputType }: InputEvent) =>
          inputType === 'historyUndo' && list.push('text')
        window.addEventListener('beforeinput', onText, true)
        return list
      })
      await open.application.evaluate(({ BrowserWindow }) => {
        const { webContents } = BrowserWindow.getAllWindows()[0]!
        const undo = webContents.undo.bind(webContents)
        webContents.undo = () => {
          ;(globalThis as LateUndo).therssLateUndo = webContents
            .executeJavaScript('window.therssUndoCommand()')
            .then(undo)
        }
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
