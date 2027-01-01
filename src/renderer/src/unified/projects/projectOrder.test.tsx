// @vitest-environment jsdom

import { act, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { FakeLibrary } from '../app/fakeLibrary.testSupport'
import { projectCopy } from '../copy/projects'
import { libraryCopy, messageCopy, PAGE_NAMES } from '../copy/common'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { edition, paper, report } from '../today/today.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

/**
 * What the user confirmed and what is on its way at the same time: a deletion is sent only for the
 * name that was in its question.
 */

let library: FakeLibrary
let app: ReturnType<typeof renderApp>
let id: string

const button = (name: string) => screen.getByRole('button', { name })
const inNav = (name: string) =>
  within(screen.getByRole('navigation')).queryByRole('button', { name })
const title = () => screen.getByRole('heading', { level: 1 })
const names = () => [...library.projectNames.values()]
const deletions = () => library.changes().filter(({ kind }) => kind === 'delete-project')
const question = (name: string) =>
  screen.getByRole('dialog', { name: projectCopy.removeQuestion(name) })
const undoButton = () => screen.queryByRole('button', { name: messageCopy.undo })
const isCurrent = (page: string) => expect(button(page)).toHaveAttribute('aria-current', 'page')

async function choose(entry: string) {
  await app.user.click(button(projectCopy.more))
  await app.user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: entry }))
}
async function rename(name: string) {
  await choose(projectCopy.rename)
  const field = screen.getByRole('textbox', { name: projectCopy.name })
  await app.user.clear(field)
  await app.user.type(field, `${name}{Enter}`)
  await act(flush)
}
const confirm = () => app.user.click(button(projectCopy.removeNow))
/** The question about the new name, and a second yes that is sent. */
async function expectAnotherQuestion(name: string) {
  expect(deletions()).toEqual([])
  expect(names()).toContain(name)
  expect(within(question(name)).getByText(projectCopy.renamed)).toBeVisible()
  expect(within(question(name)).queryByRole('alert')).toBeNull()
  expect(screen.queryByText(projectCopy.notRemoved(name))).toBeNull()
  await confirm()
  await act(flush)
  expect(deletions()).toHaveLength(1)
  expect(names()).not.toContain(name)
  expect(screen.getByText(libraryCopy.projectDeleted(name))).toBeVisible()
}
/** The undo is stored at once, but its receipt waits for the returned function. */
async function undoLate() {
  library.undo.auto = null
  await app.user.click(undoButton()!)
  const request = library.undo.last
  const receipt = library.takeBack(request.args)
  library.undo.auto = (change) => library.takeBack(change)
  return () =>
    act(async () => {
      request.reply(receipt)
      await flush()
    })
}
const renameElsewhere = (name: string) =>
  library.changeOutside(() => library.commit({ kind: 'rename-project', projectId: id, name }))
const focusWindow = () =>
  act(async () => {
    window.dispatchEvent(new Event('focus'))
    await flush()
  })

beforeEach(async () => {
  const reader = new FakeReader()
  library = reader.library
  reader.report.auto = () => report(edition({ papers: [paper('2612.24109')] }))
  id = library.putProject('Edge').id
  library.putProject('Other')
  app = renderApp(reader)
  await screen.findByRole('button', { name: /^Paper 2612.24109/u })
  await act(flush)
  await app.user.click(inNav('Edge')!)
  await waitFor(() => expect(title()).toHaveTextContent('Edge'))
})

describe('W9: before the deletion is sent', () => {
  it('the undo of another name ends: asks about the old name', async () => {
    await rename('New')
    const end = await undoLate()
    await choose(projectCopy.remove)
    expect(question('New')).toBeVisible()
    await confirm()
    expect(deletions()).toEqual([])
    await end()
    await expectAnotherQuestion('Edge')
  })

  it('the projects are read again: asks about the name from there', async () => {
    await choose(projectCopy.remove)
    renameElsewhere('New')
    library.projects.auto = null
    await focusWindow()
    const reading = library.projects.last
    library.projects.auto = () => library.reply(library.projectList())
    await confirm()
    await act(async () => {
      reading.reply(library.reply(library.projectList()))
      await flush()
    })
    await expectAnotherQuestion('New')
  })

  it('the window has only just got the focus: hears of the other process first', async () => {
    await choose(projectCopy.remove)
    renameElsewhere('New')
    library.open.auto = null
    await focusWindow()
    await confirm()
    await act(flush)
    expect(deletions()).toEqual([])
    library.open.auto = () => library.reply(null)
    await act(async () => {
      for (const call of library.open.calls) call.reply(library.reply(null))
      await flush()
    })
    await expectAnotherQuestion('New')
  })

  it('two undos in a row take back one name, and the question has the one that is left', async () => {
    await rename('New')
    await rename('Newer')
    const end = await undoLate()
    act(() => app.command('undo'))
    await choose(projectCopy.remove)
    await confirm()
    await end()
    act(() => app.command('undo'))
    await act(flush)
    expect(library.undo.count).toBe(1)
    await expectAnotherQuestion('New')
  })

  it('the project is deleted elsewhere: says so and sends nothing', async () => {
    await choose(projectCopy.remove)
    library.changeOutside(() => library.commit({ kind: 'delete-project', projectId: id }))
    await confirm()
    await act(flush)
    expect(deletions()).toEqual([])
    expect(screen.queryByRole('dialog')).toBeNull()
    isCurrent(PAGE_NAMES.library)
    expect(document.querySelector('.tr-snackbar')).toHaveTextContent(
      libraryCopy.refused.missingProject
    )
  })

  it('the projects cannot be read: does not say that it failed, and can be tried again', async () => {
    await choose(projectCopy.remove)
    library.changeOutside()
    library.projects.auto = refuse
    await focusWindow()
    await confirm()
    await act(flush)
    expect(deletions()).toEqual([])
    expect(within(question('Edge')).getByRole('alert')).toHaveTextContent(projectCopy.unverified)
    expect(screen.queryByText(libraryCopy.notSaved)).toBeNull()
    library.projects.auto = () => library.reply(library.projectList())
    await confirm()
    await act(flush)
    expect(deletions()).toHaveLength(1)
    expect(names()).toEqual(['Other'])
  })

  it('the receipt of the undo is lost and nothing can be read: deletes nothing', async () => {
    await rename('New')
    library.undo.auto = null
    await app.user.click(undoButton()!)
    library.takeBack(library.undo.last.args)
    library.projects.auto = refuse
    await choose(projectCopy.remove)
    await confirm()
    library.undo.auto = refuse
    await act(async () => {
      library.undo.last.fail()
      await flush()
    })
    expect(deletions()).toEqual([])
    expect(within(question('New')).getByRole('alert')).toHaveTextContent(projectCopy.unverified)
    library.projects.auto = () => library.reply(library.projectList())
    await confirm()
    await act(flush)
    await expectAnotherQuestion('Edge')
  })

  it('the user went to another page: stays there and tells why nothing was deleted', async () => {
    await rename('New')
    const end = await undoLate()
    await choose(projectCopy.remove)
    await confirm()
    await app.user.keyboard('{Escape}')
    await app.user.click(button(PAGE_NAMES.library))
    await end()
    expect(deletions()).toEqual([])
    expect(names()).toContain('Edge')
    expect(screen.queryByRole('dialog')).toBeNull()
    isCurrent(PAGE_NAMES.library)
    expect(button(PAGE_NAMES.library)).toHaveFocus()
    expect(screen.getByText(projectCopy.notRemoved('Edge'))).toBeVisible()
    // The next question begins without anything from this one.
    await app.user.click(inNav('Edge')!)
    await choose(projectCopy.remove)
    expect(within(question('Edge')).queryByText(projectCopy.renamed)).toBeNull()
    expect(within(question('Edge')).queryByRole('alert')).toBeNull()
  })

  it('another project does not wait', async () => {
    await rename('New')
    const end = await undoLate()
    await choose(projectCopy.remove)
    await confirm()
    await app.user.keyboard('{Escape}')
    await app.user.click(inNav('Other')!)
    await waitFor(() => expect(title()).toHaveTextContent('Other'))
    await choose(projectCopy.remove)
    await confirm()
    await act(flush)
    expect(names()).toEqual(['Edge'])
    expect(deletions()).toHaveLength(1)
    await end()
    expect(names()).toEqual(['Edge'])
    expect(deletions()).toHaveLength(1)
  })
})

it('W9-lost: a deletion that nobody can confirm is not called undone by a later check', async () => {
  await choose(projectCopy.remove)
  library.change.auto = (change) => {
    library.commit(change)
    library.projects.auto = refuse
    return refuse()
  }
  await confirm()
  await act(flush)
  expect(screen.getByRole('alert')).toHaveTextContent(libraryCopy.unknown)
  await confirm()
  await act(flush)
  expect(screen.getByRole('alert')).toHaveTextContent(projectCopy.unverified)
  expect(deletions()).toHaveLength(1)
  library.projects.auto = () => library.reply(library.projectList())
  await confirm()
  await act(flush)
  expect(screen.queryByRole('dialog')).toBeNull()
  isCurrent(PAGE_NAMES.library)
  expect(deletions()).toHaveLength(1)
  expect(names()).toEqual(['Other'])
})
