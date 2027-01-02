// @vitest-environment jsdom

import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FakeLibrary } from '../app/fakeLibrary.testSupport'
import { projectCopy } from '../copy/projects'
import { libraryCopy, PAGE_NAMES } from '../copy/common'
import { setLanguage } from '../copy/language'
import { roundTrip, toEnglish } from '../copy/roundTrip.testSupport'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

/** LA6 and LA8 for the projects: every state changes its language while it is on screen. */

let library: FakeLibrary
let app: ReturnType<typeof renderApp>
const nav = () => within(screen.getByRole('navigation'))
const field = () => screen.getByRole('textbox', { name: projectCopy.name })
const press = async (name: string) => {
  await app.user.click(screen.getByRole('button', { name }))
  await act(flush)
}
const choose = async (entry: string) => {
  await press(projectCopy.more)
  await app.user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: entry }))
}

beforeEach(async () => {
  setLanguage('zh')
  const reader = new FakeReader()
  library = reader.library
  library.putProject('Edge')
  app = renderApp(reader)
  await act(flush)
  await app.user.click(nav().getByRole('button', { name: 'Edge' }))
  await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Edge'))
  await act(flush)
})
afterEach(() => setLanguage('zh'))

describe('a project', () => {
  it('changes its empty page and its menu', async () => {
    await press(projectCopy.more)
    roundTrip(() => {
      expect(screen.getByText('No papers in this project yet')).toBeVisible()
      expect(screen.getByRole('menuitem', { name: 'Delete project' })).toBeVisible()
      expect(document.querySelector('.tr-project-count')).toHaveTextContent('0 papers')
    })
  })

  it('changes the problem of a name, and keeps what was typed', async () => {
    await press(projectCopy.create)
    await app.user.type(field(), 'Edge{Enter}')
    await act(flush)
    expect(screen.getByRole('alert')).toHaveTextContent(libraryCopy.refused.duplicate)
    roundTrip(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(libraryCopy.refused.duplicate)
      expect(field()).toHaveValue('Edge')
    })
    await app.user.clear(field())
    await app.user.type(field(), '{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent(projectCopy.blank)
    roundTrip(() => expect(screen.getByRole('alert')).toHaveTextContent('Enter a project name'))
  })

  it('says a late failure in the new language', async () => {
    library.change.auto = null
    await choose(projectCopy.rename)
    await app.user.clear(field())
    await app.user.type(field(), 'New{Enter}')
    toEnglish()
    library.change.last.reply(library.reply({ result: 'failed', problem: 'busy' }))
    await act(flush)
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(libraryCopy.notSaved)
    toEnglish(() => expect(field()).toHaveValue('New'))
    act(() => setLanguage('zh'))
    expect(alert).toHaveTextContent('没有保存。请重试。')
  })

  it('changes the question before it is deleted, and the message after a lost project', async () => {
    await choose(projectCopy.remove)
    roundTrip(() => {
      const dialog = screen.getByRole('dialog', { name: 'Delete the project “Edge”?' })
      expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeVisible()
    })
    library.change.auto = () => library.reply({ result: 'refused', reason: 'missing' } as never)
    await press(projectCopy.removeNow)
    expect(screen.getByRole('button', { name: PAGE_NAMES.library })).toHaveAttribute(
      ...(['aria-current', 'page'] as const)
    )
    expect(screen.getByText(libraryCopy.refused.missingProject)).toBeVisible()
    roundTrip(() => expect(screen.getByText(libraryCopy.refused.missingProject)).toBeVisible())
  })
})
