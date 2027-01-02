import { expect } from '@playwright/test'
import type { TrialControl, TrialLeave } from '../../src/main/trial/control'
import type { OpenTrial } from './unifiedTrial'

/** The question before a window closes. Contract: M4_CONTRACT.md, section 10. */

export const NOTHING = { notes: false, settings: false, saving: false }

/** Every question until now, with what is not saved. */
export const leaves = ({ application }: Pick<OpenTrial, 'application'>) =>
  application.evaluate((): readonly TrialLeave[] =>
    (globalThis as { therssTrial?: TrialControl }).therssTrial!.leaves()
  )

/** Presses the button of the only window and does not wait for the result. */
export const requestClose = ({ application }: Pick<OpenTrial, 'application'>) =>
  application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())

export const isFrozen = ({ page }: Pick<OpenTrial, 'page'>) =>
  page.evaluate(() => document.body.hasAttribute('inert'))

/** Closes the window and answers “返回”. The window and its page stay. */
export async function closeAndReturn(
  open: OpenTrial,
  unsaved: Partial<typeof NOTHING>
): Promise<void> {
  const before = (await leaves(open)).length
  await open.control('answer', 'leave', { value: false })
  await requestClose(open)
  await expect.poll(() => leaves(open)).toHaveLength(before + 1)
  expect((await leaves(open)).at(-1)).toEqual({ kind: 'close', ...NOTHING, ...unsaved })
  await expect.poll(() => isFrozen(open)).toBe(false)
}

/** Closes the window and answers “不保存并关闭”. The files stay, so they can be read. */
export async function closeWithoutSaving(
  open: OpenTrial,
  unsaved: Partial<typeof NOTHING>
): Promise<void> {
  const before = (await leaves(open)).length
  const closed = open.page.waitForEvent('close')
  await requestClose(open)
  await closed
  const all = await leaves(open)
  expect(all.slice(before)).toEqual([{ kind: 'close', ...NOTHING, ...unsaved }])
}
