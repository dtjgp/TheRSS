// @vitest-environment jsdom

import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { libraryCopy, listCopy, messageCopy, PAGE_NAMES, readerCopy } from './copy/common'
import { chineseIn } from './copy/chineseIn.testSupport'
import { setLanguage } from './copy/language'
import { projectCopy } from './copy/projects'
import { SETTINGS_TAB_NAMES } from './copy/settings'
import { FakeReader, flush } from './today/fakeReader.testSupport'
import { FIRST } from './today/today.testSupport'
import { renderApp } from './unifiedApp.testSupport'

/**
 * Every page changes its language while it is open. The content of the test has no Chinese letters,
 * so each one that is left is a text that was kept from the time before the change.
 */
beforeEach(() => setLanguage('zh'))
afterEach(() => setLanguage('zh'))

const residue = (): readonly string[] => [
  ...new Set(chineseIn(document.body).map(({ text, place }) => `${place}: ${text}`))
]
/** Changes the language of what is open now. The page must have had Chinese texts before. */
function change(): void {
  expect(chineseIn(document.body).length).toBeGreaterThan(5)
  act(() => setLanguage('en'))
  expect(residue()).toEqual([])
}
const openPage = async (user: ReturnType<typeof renderApp>['user'], name: string) => {
  await user.click(screen.getByRole('button', { name: new RegExp(`^${name}`, 'u') }))
  await act(flush)
}

describe('a change of the language on an open page', () => {
  it.each(Object.keys(PAGE_NAMES) as (keyof typeof PAGE_NAMES)[])(
    'leaves no text behind: %s',
    async (page) => {
      const { user } = renderApp()
      await screen.findByRole('button', { name: new RegExp(`^Paper ${FIRST}`, 'u') })
      await openPage(user, PAGE_NAMES[page])
      change()
    }
  )

  it.each(Object.keys(SETTINGS_TAB_NAMES) as (keyof typeof SETTINGS_TAB_NAMES)[])(
    'leaves no text behind in the settings: %s',
    async (tab) => {
      const { user } = renderApp()
      await openPage(user, PAGE_NAMES.settings)
      await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES[tab] }))
      await act(flush)
      change()
    }
  )

  it('leaves no text behind in an open paper, its message and the help', async () => {
    const { user, command } = renderApp()
    await user.click(
      await screen.findByRole('button', { name: new RegExp(`^Paper ${FIRST}`, 'u') })
    )
    await act(flush)
    await user.click(screen.getAllByRole('button', { name: listCopy.save })[0]!)
    await waitFor(() => expect(screen.getByText(libraryCopy.marks.saved.on)).toBeVisible())
    expect(screen.getByRole('button', { name: messageCopy.undo })).toBeVisible()
    act(() => command('open-help'))
    change()
  })
})

it('needs no new page for the change', async () => {
  const { user } = renderApp(new FakeReader())
  await openPage(user, PAGE_NAMES.discover)
  const question = screen.getAllByRole<HTMLTextAreaElement>('textbox')[0]!
  await user.type(question, 'How to prune?')
  act(() => setLanguage('en'))
  expect(question.isConnected).toBe(true)
  expect([question.value, document.activeElement]).toEqual(['How to prune?', question])
})

it('keeps the open form for a new project with its focus and its selection (R1-03)', async () => {
  const { user } = renderApp()
  await user.click(await screen.findByRole('button', { name: new RegExp(`^Paper ${FIRST}`, 'u') }))
  await act(flush)
  await user.click(screen.getByRole('button', { name: readerCopy.joinProject }))
  await user.click(screen.getByRole('menuitem', { name: projectCopy.create }))
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: projectCopy.name })
  await user.type(field, 'Edge')
  field.setSelectionRange(1, 3)
  for (const language of ['en', 'zh'] as const) {
    act(() => setLanguage(language))
    expect(field.isConnected).toBe(true)
    expect(field).toHaveFocus()
    expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(['Edge', 1, 3])
  }
})
