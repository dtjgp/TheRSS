// @vitest-environment jsdom

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LibraryChange } from '../../../../shared/library'
import { arxivKey, type FakeLibrary } from '../app/fakeLibrary.testSupport'
import { projectCopy } from '../copy/projects'
import { libraryCopy, listCopy, messageCopy, PAGE_NAMES, readerCopy } from '../copy/common'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { edition, paper, report } from '../today/today.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

/** W6 to W9 as the user does them, in the whole application. */

const ID = '2612.24109'
const PAPER = arxivKey(ID)
const { unknownAddition, unknown, notSaved, refused } = libraryCopy

let reader: FakeReader
let library: FakeLibrary
let app: ReturnType<typeof renderApp>

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const press = (name: string) => app.user.click(button(name))
const nav = () => within(screen.getByRole('navigation'))
const inNav = (name: string) => nav().queryByRole('button', { name })
const field = () => screen.getByRole('textbox', { name: projectCopy.name })
const noField = () => expect(screen.queryByRole('textbox', { name: projectCopy.name })).toBeNull()
const title = () => screen.getByRole('heading', { level: 1 })
const menu = () => within(screen.getByRole('menu'))
const item = (name: string) => menu().getByRole('menuitemcheckbox', { name })
const names = () => [...library.projectNames.values()]
const membership = () => library.stateOf(PAPER).projectIds
const undoButton = () => screen.queryByRole('button', { name: messageCopy.undo })
const save = (name: string) => app.user.type(field(), `${name}{Enter}`)

const holds = () => {
  library.change.auto = null
}
const fails = () => {
  library.change.auto = () => library.reply({ result: 'failed', problem: 'busy' })
}
const commits = () => {
  library.change.auto = (change) => library.commit(change)
}
/** The write is stored, but neither its receipt nor the read after it arrives. */
const loses = (isReadPossible = false) => {
  library.change.auto = (change) => {
    library.commit(change)
    if (!isReadPossible) library.projects.auto = refuse
    return refuse()
  }
}
const reads = () => {
  library.projects.auto = () => library.reply(library.projectList())
}
const finish = async () => {
  library.finishChange()
  await act(flush)
}

beforeEach(() => {
  reader = new FakeReader()
  library = reader.library
  reader.report.auto = () => report(edition({ papers: [paper(ID), paper('2612.24110')] }))
  // Without an unread paper the page has its plain name.
  for (const key of [PAPER, arxivKey('2612.24110')]) library.put(key, { marks: { read: true } })
})
async function start() {
  app = renderApp(reader)
  await screen.findByRole('button', { name: new RegExp(`^Paper ${ID}`, 'u') })
  await act(flush)
}
/** The menu of the reader of the paper. */
async function openProjects() {
  await app.user.click(button(new RegExp(`^Paper ${ID}`, 'u')))
  await act(flush)
  await press(readerCopy.joinProject)
}
async function openProject(name: string) {
  await app.user.click(inNav(name)!)
  await waitFor(() => expect(title()).toHaveTextContent(name))
}
async function choose(entry: string) {
  await press(projectCopy.more)
  await app.user.click(menu().getByRole('menuitem', { name: entry }))
}

describe('W6: a paper in a project', () => {
  beforeEach(async () => {
    library.putProject('Edge')
    library.putProject('Other')
    await start()
    await openProjects()
  })

  it('W6-ok: shows the choice at once, and the menu stays for another one', async () => {
    holds()
    await app.user.click(item('Edge'))
    expect(item('Edge')).toBeChecked()
    expect(membership()).toEqual([])
    await finish()
    expect(screen.getByText(libraryCopy.member('Edge', true))).toBeVisible()
    commits()
    await app.user.click(item('Other'))
    await act(flush)
    expect(membership()).toHaveLength(2)
    await app.user.click(item('Edge'))
    await act(flush)
    expect(item('Edge')).not.toBeChecked()
    expect(screen.getByText(libraryCopy.member('Edge', false))).toBeVisible()
    expect(membership()).toHaveLength(1)
  })

  it('W6-again: the last of several quick clicks decides', async () => {
    holds()
    await app.user.click(item('Edge'))
    await app.user.dblClick(item('Edge'))
    expect(item('Edge')).toBeChecked()
    commits()
    await finish()
    expect(item('Edge')).toBeChecked()
    expect(membership()).toHaveLength(1)
  })

  it('W6-fail: puts the choice back and says so', async () => {
    fails()
    await app.user.click(item('Edge'))
    await act(flush)
    expect(item('Edge')).not.toBeChecked()
    expect(screen.getByText(notSaved)).toBeVisible()
    expect(item('Edge')).toBeEnabled()
  })

  it('W6-lost: keeps what the library has', async () => {
    loses(true)
    await app.user.click(item('Edge'))
    await act(flush)
    expect(item('Edge')).toBeChecked()
    expect(membership()).toHaveLength(1)
  })

  it('W6-undo: takes only this project back', async () => {
    await app.user.click(item('Other'))
    await act(flush)
    await app.user.click(item('Edge'))
    await act(flush)
    await app.user.click(undoButton()!)
    await act(flush)
    expect(membership()).toEqual([library.projectList()[1]!.id])
  })

  it('W6-away: changes only its own paper after the user went on', async () => {
    holds()
    await app.user.click(item('Edge'))
    await press(PAGE_NAMES.library)
    const focused = document.activeElement
    await finish()
    expect(membership()).toHaveLength(1)
    expect(library.stateOf(arxivKey('2612.24110')).projectIds).toEqual([])
    expect(focused).toHaveFocus()
    expect(screen.getByText(libraryCopy.member('Edge', true))).toBeVisible()
  })
})

describe('W7: a new project', () => {
  it('W7-ok: has the field in the navigation, and nothing is shown before it is stored', async () => {
    await start()
    holds()
    await press(projectCopy.create)
    expect(field()).toHaveFocus()
    expect(field()).toHaveValue('')
    await save(' Edge ')
    expect(button(projectCopy.save)).toBeDisabled()
    expect(field()).toHaveAttribute('readonly')
    expect(inNav('Edge')).toBeNull()
    await finish()
    expect(inNav('Edge')).toHaveFocus()
    noField()
    expect(screen.getByText(libraryCopy.projectCreated('Edge'))).toBeVisible()
    // It is not opened by itself.
    expect(button(PAGE_NAMES.today)).toHaveAttribute('aria-current', 'page')
  })

  it('W7-ok: from the menu of a paper is one write, which also joins it', async () => {
    await start()
    await openProjects()
    await app.user.click(menu().getByRole('menuitem', { name: projectCopy.create }))
    expect(field()).toHaveFocus()
    await save('Edge')
    await act(flush)
    expect(library.changes()).toMatchObject([
      { kind: 'create-project', name: 'Edge', first: { key: PAPER } }
    ])
    expect(item('Edge')).toBeChecked()
    expect(item('Edge')).toHaveFocus()
    expect(menu().getByRole('menuitem', { name: projectCopy.create })).toBeEnabled()
  })

  it('W7-fail: keeps the name and says why beside it', async () => {
    await start()
    fails()
    await press(projectCopy.create)
    await save('Edge')
    await act(flush)
    expect(screen.getByRole('alert')).toHaveTextContent(notSaved)
    expect(field()).toHaveValue('Edge')
    expect(field()).toHaveFocus()
    commits()
    await app.user.keyboard('{Enter}')
    await act(flush)
    expect(names()).toEqual(['Edge'])
  })

  it('W7-lost: finds the project when only the receipt was lost', async () => {
    await start()
    loses(true)
    await press(projectCopy.create)
    await save('Edge')
    await act(flush)
    expect(inNav('Edge')).toBeVisible()
    expect(names()).toEqual(['Edge'])
  })

  it('W7-again: a second press sends nothing', async () => {
    await start()
    holds()
    await press(projectCopy.create)
    await save('Edge{Enter}')
    await press(projectCopy.save)
    await app.user.keyboard('{Escape}')
    expect(field()).toHaveValue('Edge')
    expect(library.change.count).toBe(1)
    await finish()
    expect(names()).toEqual(['Edge'])
  })

  it('W7-again: Enter that stays down does not send a failed name again', async () => {
    await start()
    fails()
    await press(projectCopy.create)
    await save('Edge')
    await act(flush)
    fireEvent.keyDown(field(), { key: 'Enter', repeat: true })
    await act(flush)
    expect(library.change.count).toBe(1)
  })

  it('W7-away: a late receipt moves neither the page nor the focus', async () => {
    await start()
    holds()
    await press(projectCopy.create)
    await save('Edge')
    await press(PAGE_NAMES.library)
    await finish()
    expect(button(PAGE_NAMES.library)).toHaveFocus()
    expect(button(PAGE_NAMES.library)).toHaveAttribute('aria-current', 'page')
    expect(inNav('Edge')).toBeVisible()
  })

  it('W7-away: a failure after the menu was closed is told in the message bar', async () => {
    await start()
    await openProjects()
    holds()
    await app.user.click(menu().getByRole('menuitem', { name: projectCopy.create }))
    await save('Edge')
    await press(PAGE_NAMES.library)
    library.change.last.reply(library.reply({ result: 'failed', problem: 'busy' }))
    await act(flush)
    expect(screen.getByText(notSaved)).toBeVisible()
    await press(PAGE_NAMES.today)
    await openProjects()
    expect(field()).toHaveValue('Edge')
  })

  it('W7-undo: removes the project again, also as the project of the paper', async () => {
    await start()
    await openProjects()
    await app.user.click(menu().getByRole('menuitem', { name: projectCopy.create }))
    await save('Edge')
    await act(flush)
    await app.user.click(undoButton()!)
    await act(flush)
    expect(names()).toEqual([])
    expect(membership()).toEqual([])
    expect(inNav('Edge')).toBeNull()
  })
})

describe('W7-lost/again: an older creation does not take the undo of something newer', () => {
  const createIsLost = async () => {
    await start()
    loses()
    await press(projectCopy.create)
    await save('Edge')
    await act(flush)
    expect(screen.getByRole('alert')).toHaveTextContent(unknownAddition)
    commits()
    reads()
  }
  const createAgain = async () => {
    await app.user.click(field())
    await app.user.keyboard('{Enter}')
    await act(flush)
    noField()
    const sent = library.changes().filter(({ kind }) => kind === 'create-project')
    expect(new Set(sent.map((change) => (change as { projectId: string }).projectId)).size).toBe(1)
    expect(sent).toHaveLength(2)
  }

  it('that is another name (W8), which the project then has', async () => {
    await createIsLost()
    // Reading again shows the project, and the user gives it another name.
    await app.user.click(inNav(projectCopy.retry)!)
    await act(flush)
    await openProject('Edge')
    await choose(projectCopy.rename)
    const title = within(screen.getByRole('main')).getByRole('textbox')
    await app.user.clear(title)
    await app.user.type(title, 'New{Enter}')
    await act(flush)
    expect(names()).toEqual(['New'])

    await createAgain()
    expect(inNav('New')).toBeVisible()
    expect(inNav('Edge')).toBeNull()
    // The bar and the command both take the name back, not the project.
    act(() => app.command('undo'))
    await act(flush)
    expect(names()).toEqual(['Edge'])
    expect(library.undo.count).toBe(1)
  })

  it('that is a mark of another work', async () => {
    await createIsLost()
    await app.user.click(screen.getAllByRole('button', { name: listCopy.save })[1]!)
    await act(flush)
    expect(screen.getByText(libraryCopy.marks.saved.on)).toBeVisible()
    await createAgain()
    if (undoButton()) await app.user.click(undoButton()!)
    else act(() => app.command('undo'))
    await act(flush)
    expect(library.marks(arxivKey('2612.24110')).saved).toBe(false)
    expect(names()).toEqual(['Edge'])
  })
})

describe('W8 and W9: another name and the end of a project', () => {
  let id: string
  beforeEach(async () => {
    id = library.putProject('Edge').id
    library.put(PAPER, { projectIds: [id] })
    await start()
    await openProject('Edge')
  })
  const rename = async (name: string) => {
    await choose(projectCopy.rename)
    expect(field()).toHaveValue('Edge')
    expect(field()).toHaveFocus()
    await app.user.clear(field())
    await save(name)
  }
  const askToDelete = async () => {
    await choose(projectCopy.remove)
    return within(screen.getByRole('dialog', { name: projectCopy.removeQuestion('Edge') }))
  }
  const remove = async () => {
    const dialog = await askToDelete()
    await app.user.click(dialog.getByRole('button', { name: projectCopy.removeNow }))
  }
  const onLibraryPage = () =>
    expect(button(PAGE_NAMES.library)).toHaveAttribute('aria-current', 'page')

  it('W8-ok: changes the name at every place, after it was stored', async () => {
    holds()
    await rename('New')
    expect(inNav('Edge')).toBeVisible()
    expect(button(projectCopy.save)).toBeDisabled()
    await finish()
    expect(title()).toHaveTextContent('New')
    expect(inNav('New')).toHaveAttribute('aria-current', 'page')
    expect(inNav('Edge')).toBeNull()
    expect(screen.getByText(libraryCopy.projectRenamed('New'))).toBeVisible()
    expect(button(projectCopy.more)).toHaveFocus()
  })

  it('W8-fail: keeps the name that was typed, and the old one elsewhere', async () => {
    fails()
    await rename('New')
    await act(flush)
    expect(screen.getByRole('alert')).toHaveTextContent(notSaved)
    expect(field()).toHaveValue('New')
    expect(inNav('Edge')).toBeVisible()
  })

  it('W8-lost: says that nobody knows, and never that it failed', async () => {
    loses()
    await rename('New')
    await act(flush)
    expect(screen.getByRole('alert')).toHaveTextContent(unknown)
    expect(screen.queryByText(notSaved)).toBeNull()
  })

  it('W8-again: a second press sends nothing', async () => {
    holds()
    await rename('New{Enter}{Enter}')
    await press(projectCopy.save)
    expect(library.change.count).toBe(1)
    await finish()
    expect(names()).toEqual(['New'])
  })

  it('W8-away: a late receipt does not lead back', async () => {
    holds()
    await rename('New')
    await press(PAGE_NAMES.today)
    await finish()
    expect(button(PAGE_NAMES.today)).toHaveFocus()
    expect(inNav('New')).not.toHaveAttribute('aria-current')
  })

  it('W8-undo: gives the old name back', async () => {
    await rename('New')
    await act(flush)
    await app.user.click(undoButton()!)
    await act(flush)
    expect(title()).toHaveTextContent('Edge')
    expect(inNav('Edge')).toBeVisible()
  })

  it('W9-ok: asks first, then goes to the library and keeps the paper', async () => {
    const dialog = await askToDelete()
    expect(dialog.getByText(projectCopy.removeText)).toBeVisible()
    expect(dialog.queryByText(projectCopy.renamed)).toBeNull()
    await app.user.click(dialog.getByRole('button', { name: projectCopy.cancel }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(library.change.count).toBe(0)
    expect(button(projectCopy.more)).toHaveFocus()

    holds()
    await remove()
    expect(inNav('Edge')).toBeInTheDocument()
    expect(button(projectCopy.removeNow)).toBeDisabled()
    await finish()
    expect(screen.queryByRole('dialog')).toBeNull()
    onLibraryPage()
    expect(inNav('Edge')).toBeNull()
    expect(screen.getByText(libraryCopy.projectDeleted('Edge'))).toBeVisible()
    expect(library.marks(PAPER).read).toBe(true)
    expect(document.activeElement).not.toBe(document.body)
  })

  it('W9-fail: stays in the dialog with the reason', async () => {
    fails()
    await remove()
    await act(flush)
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('alert')).toHaveTextContent(notSaved)
    expect(dialog.getByRole('button', { name: projectCopy.removeNow })).toBeEnabled()
    expect(names()).toEqual(['Edge'])
    await app.user.keyboard('{Escape}')
    // The next question begins without the old reason.
    await askToDelete()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('W9-lost: goes on when the project is gone, and else says that nobody knows', async () => {
    loses()
    await remove()
    await act(flush)
    expect(screen.getByRole('alert')).toHaveTextContent(unknown)
    reads()
    commits()
    // The project does not exist any more, so there is nothing left to delete.
    await press(projectCopy.removeNow)
    await act(flush)
    expect(screen.queryByRole('dialog')).toBeNull()
    onLibraryPage()
    // The hidden page of the project says the same.
    expect(document.querySelector('.tr-snackbar')).toHaveTextContent(refused.missingProject)
  })

  it('W9-again: a second press sends nothing', async () => {
    holds()
    const dialog = await askToDelete()
    await app.user.dblClick(dialog.getByRole('button', { name: projectCopy.removeNow }))
    await app.user.keyboard('{Enter}')
    expect(library.change.count).toBe(1)
    await finish()
    expect(names()).toEqual([])
  })

  it('W9-away: a late receipt leaves the user on another page', async () => {
    holds()
    await remove()
    await app.user.keyboard('{Escape}')
    await press(PAGE_NAMES.today)
    await finish()
    expect(button(PAGE_NAMES.today)).toHaveAttribute('aria-current', 'page')
    expect(button(PAGE_NAMES.today)).toHaveFocus()
    expect(inNav('Edge')).toBeNull()
  })

  it('W9-away: a late failure is told after the dialog was closed', async () => {
    holds()
    await remove()
    await app.user.keyboard('{Escape}')
    library.change.last.reply(library.reply({ result: 'failed', problem: 'busy' }))
    await act(flush)
    expect(screen.getByText(notSaved)).toBeVisible()
    expect(title()).toHaveTextContent('Edge')
  })

  it('W9-away: a late receipt does not close the question about another project', async () => {
    library.putProject('Other')
    await act(async () => {
      library.changeOutside()
      window.dispatchEvent(new Event('focus'))
      await flush()
    })
    holds()
    await remove()
    await app.user.keyboard('{Escape}')
    await openProject('Other')
    await choose(projectCopy.remove)
    await finish()
    expect(inNav('Edge')).toBeNull()
    const question = { name: projectCopy.removeQuestion('Other') }
    expect(screen.getByRole('dialog', question)).toBeVisible()
  })

  const entry = (name: string) => menu().getByRole('menuitem', { name })
  const renamedElsewhere = (name: string) =>
    act(async () => {
      library.changeOutside(() => library.commit({ kind: 'rename-project', projectId: id, name }))
      window.dispatchEvent(new Event('focus'))
      await flush()
    })

  it('W8/W9: a project cannot be deleted while its name is saved', async () => {
    holds()
    await rename('New')
    await press(projectCopy.more)
    expect(entry(projectCopy.remove)).toBeDisabled()
    expect(entry(projectCopy.rename)).toBeEnabled()
    await app.user.keyboard('{Escape}')
    await finish()
    await choose(projectCopy.remove)
    expect(screen.getByRole('dialog', { name: projectCopy.removeQuestion('New') })).toBeVisible()
  })

  it('W8/W9: a name cannot be saved while the project is deleted', async () => {
    await choose(projectCopy.rename)
    await app.user.type(field(), ' 2')
    holds()
    await remove()
    await app.user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(button(projectCopy.save)).toBeDisabled()
    await app.user.type(field(), '{Enter}')
    await press(projectCopy.more)
    expect(entry(projectCopy.rename)).toBeDisabled()
    expect(entry(projectCopy.remove)).toBeEnabled()
    expect(library.change.count).toBe(1)
    await finish()
    onLibraryPage()
    expect(screen.getByText(libraryCopy.projectDeleted('Edge'))).toBeVisible()
  })

  it('W9: asks again when the project gets another name behind the question', async () => {
    const old = await askToDelete()
    old.getByRole('button', { name: projectCopy.removeNow }).focus()
    await renamedElsewhere('New')
    const dialog = screen.getByRole('dialog', { name: projectCopy.removeQuestion('New') })
    expect(within(dialog).getByText(projectCopy.renamed)).toBeVisible()
    // A key that was meant for the old question does not answer the new one.
    expect(within(dialog).getByRole('heading')).toHaveFocus()
    await app.user.keyboard('{Enter}')
    expect(library.change.count).toBe(0)
    await app.user.click(within(dialog).getByRole('button', { name: projectCopy.removeNow }))
    await act(flush)
    expect(names()).toEqual([])
    expect(screen.getByText(libraryCopy.projectDeleted('New'))).toBeVisible()
  })

  it('W9: a deletion that is on its way keeps its question, and asks again when it failed', async () => {
    holds()
    await remove()
    await renamedElsewhere('New')
    expect(inNav('New')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: projectCopy.removeQuestion('Edge') })).toBeVisible()
    library.change.last.reply(library.reply({ result: 'failed', problem: 'busy' }))
    await act(flush)
    const dialog = screen.getByRole('dialog', { name: projectCopy.removeQuestion('New') })
    // The reason of the failure is still there.
    expect(within(dialog).getByRole('alert')).toHaveTextContent(notSaved)
    expect(library.change.count).toBe(1)
  })

  it('W9: Escape also leaves a question that was asked again', async () => {
    await askToDelete()
    await renamedElsewhere('New')
    await app.user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(title()).toHaveFocus()
    expect(library.change.count).toBe(0)
  })

  it('W9-undo: gives the project back with its papers, and does not lead back', async () => {
    await remove()
    await act(flush)
    await app.user.click(undoButton()!)
    await act(flush)
    expect(inNav('Edge')).toBeVisible()
    expect(membership()).toEqual([id])
    onLibraryPage()
    await openProject('Edge')
    expect(document.querySelector('.tr-project-count')).toHaveTextContent(/^1 /u)
  })

  it('W9: a project that is removed elsewhere leaves a page with one way out', async () => {
    library.changeOutside(() =>
      library.commit({ kind: 'delete-project', projectId: id } as LibraryChange)
    )
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await flush()
    })
    await act(flush)
    expect(screen.getByText(projectCopy.gone)).toBeVisible()
    await press(projectCopy.toLibrary)
    onLibraryPage()
  })
})
