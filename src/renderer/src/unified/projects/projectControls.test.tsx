// @vitest-environment jsdom

import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LIBRARY_WORK_PROJECTS_MAX } from '../../../../shared/library'
import { arxivKey, type FakeLibrary } from '../app/fakeLibrary.testSupport'
import type { WorkRef } from '../app/library'
import { workRef } from '../app/library.testSupport'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { ContextMenu } from '../components/ContextMenu'
import { MenuButton } from '../components/Menu'
import { projectCopy } from '../copy/projects'
import { libraryCopy, readerCopy } from '../copy/common'
import { ICON_PATHS } from '../icons/paths'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { ProjectMenu } from './ProjectMenu'
import { ProjectNav } from './ProjectNav'
import { ProjectPage } from './ProjectPage'

/** The field, the menus and the states of the projects, without the pages around them. */

const PAPER = workRef().key
const { refused } = libraryCopy
/** A long name without a space, with the text of an element. */
const LONG = `<b>QA</b>${'K'.repeat(100)}`

let reader: FakeReader
let library: FakeLibrary
let view: ReturnType<typeof renderWithServices>
let user: ReturnType<typeof userEvent.setup>
beforeEach(() => {
  reader = new FakeReader()
  library = reader.library
  user = userEvent.setup()
})

async function show(element: React.ReactElement) {
  view = renderWithServices(element, fakeApi(reader))
  await act(async () => {
    view.services.library.start()
    view.services.library.request([PAPER])
    await flush()
  })
}
const showNav = () => show(<ProjectNav current={null} onOpen={vi.fn()} />)
const menuOf = (work: WorkRef) => (
  <MenuButton
    label="open"
    trigger={({ toggle }) => (
      <button type="button" onClick={toggle}>
        open
      </button>
    )}
  >
    <ProjectMenu work={work} />
  </MenuButton>
)
const showMenu = async () => {
  await show(menuOf(workRef()))
  await user.click(screen.getByRole('button', { name: 'open' }))
}
const showNarrow = async () => {
  await showNav()
  await user.click(screen.getByRole('button', { name: projectCopy.projects }))
}
const button = (name: string) => screen.getByRole('button', { name })
const menu = () => within(screen.getByRole('menu'))
const createEntry = () => menu().getByRole('menuitem', { name: projectCopy.create })
/** The narrow menu shows the same field as the list behind it, which the styles hide. */
const field = () => screen.getAllByRole('textbox').at(-1)!
const alerts = () => screen.queryAllByRole('alert').map(({ textContent }) => textContent)
const names = () => [...library.projectNames.values()]
const again = () =>
  act(async () => {
    view.services.library.retry()
    await flush()
  })

describe('the field for a name', () => {
  const type = async (name: string) => {
    await user.click(button(projectCopy.create))
    fireEvent.change(field(), { target: { value: name } })
  }

  it.each([
    ['x'.repeat(121), refused.nameLimit],
    ['one\u0007two', projectCopy.badCharacter]
  ])('says why it cannot be saved: %j', async (name, problem) => {
    await showNav()
    await type(name)
    expect(alerts()).toEqual([problem])
    expect(field()).toHaveAccessibleDescription(problem)
    expect(field()).toBeInvalid()
    expect(button(projectCopy.save)).toBeDisabled()
    await user.type(field(), '{Enter}')
    expect(library.change.count).toBe(0)
  })

  it('takes 120 characters', async () => {
    await showNav()
    await type('x'.repeat(120))
    await user.click(button(projectCopy.save))
    await act(flush)
    expect(names()).toEqual(['x'.repeat(120)])
  })

  it('needs a name, but does not ask for one before Enter', async () => {
    await showNav()
    await user.click(button(projectCopy.create))
    expect(alerts()).toEqual([])
    await user.keyboard('  {Enter}')
    expect(alerts()).toEqual([projectCopy.blank])
    expect(library.change.count).toBe(0)
  })

  it('says that the name is used, whatever its capitals, and takes another one', async () => {
    library.putProject('Edge')
    await showNav()
    await type('EDGE')
    await user.type(field(), '{Enter}')
    await act(flush)
    expect(alerts()).toEqual([refused.duplicate])
    expect(field()).toHaveValue('EDGE')
    await user.type(field(), '2')
    expect(alerts()).toEqual([])
    await user.keyboard('{Enter}')
    await act(flush)
    expect(names()).toEqual(['Edge', 'EDGE2'])
  })

  it('ends with Escape and gives the focus back, without doing anything else', async () => {
    const onEscape = vi.fn()
    await showNav()
    document.addEventListener('keydown', onEscape)
    await user.click(button(projectCopy.create))
    await user.keyboard('Edge{Escape}')
    document.removeEventListener('keydown', onEscape)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(button(projectCopy.create)).toHaveFocus()
    expect(onEscape.mock.calls.at(-1)![0]).toHaveProperty('defaultPrevented', true)
    // The next one starts empty.
    await user.click(button(projectCopy.create))
    expect(field()).toHaveValue('')
  })

  it('ends when it is left empty, but keeps a name', async () => {
    await showNav()
    await user.click(button(projectCopy.create))
    await user.click(document.body)
    await act(flush)
    expect(screen.queryByRole('textbox')).toBeNull()
    await type('Edge')
    await user.click(document.body)
    await act(flush)
    expect(field()).toHaveValue('Edge')
    expect(library.change.count).toBe(0)
    await user.click(button(projectCopy.create))
    expect(field()).toHaveFocus()
  })

  it('leaves Enter and Escape to an input method', async () => {
    await showNav()
    await type('bianyuan')
    for (const key of ['Enter', 'Escape']) fireEvent.keyDown(field(), { key, isComposing: true })
    expect(field()).toHaveValue('bianyuan')
    expect(library.change.count).toBe(0)
  })

  it('does not take the key that opened it, nor one that stays down', async () => {
    await showNav()
    act(() => button(projectCopy.create).focus())
    await user.keyboard('{Enter>}')
    expect(field()).toHaveFocus()
    for (let count = 0; count < 3; count++)
      fireEvent.keyDown(field(), { key: 'Enter', repeat: true })
    expect(alerts()).toEqual([])
    await user.keyboard('{/Enter}Edge{Enter>4/}')
    await act(flush)
    expect(library.change.count).toBe(1)
  })
})

describe('the menu of a paper', () => {
  it('shows a name as text, also when it is long', async () => {
    library.putProject(LONG)
    await showMenu()
    expect(menu().getByRole('menuitemcheckbox', { name: LONG })).toBeEnabled()
    expect(document.querySelector('b')).toBeNull()
  })

  it('is used with the keyboard, and Escape ends the field before the menu', async () => {
    library.putProject('Edge')
    await showMenu()
    expect(menu().getByRole('menuitemcheckbox')).toHaveFocus()
    await user.keyboard('{Enter}')
    await act(flush)
    expect(library.stateOf(PAPER).projectIds).toHaveLength(1)
    await user.keyboard('{ArrowDown}')
    expect(createEntry()).toHaveFocus()
    await user.keyboard(' ')
    expect(field()).toHaveFocus()
    await user.keyboard('New name')
    // The arrows move the cursor, and Tab reaches the buttons of the field.
    await user.keyboard('{ArrowUp}{Tab}')
    expect(button(projectCopy.save)).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(createEntry()).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(button('open')).toHaveFocus()
    expect(library.change.count).toBe(1)
  })

  it('stays open at one point of the window while a long name scrolls in its field', async () => {
    const onClose = vi.fn()
    await show(
      <ContextMenu label="row" position={{ x: 0, y: 0 }} onClose={onClose}>
        <ProjectMenu work={workRef()} />
      </ContextMenu>
    )
    await user.click(createEntry())
    fireEvent.scroll(field())
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.scroll(document.body)
    expect(onClose).toHaveBeenCalledOnce()
  })

  describe('takes a repeated click only for the entry that was clicked before', () => {
    const item = (name: string) => menu().getByRole('menuitemcheckbox', { name })
    /** The clicks of one series, at one point of the screen. */
    const series = async (...targets: (() => HTMLElement)[]) => {
      for (const [at, target] of targets.entries()) {
        fireEvent.click(target(), { detail: at + 1 })
        await act(flush)
      }
    }
    const kinds = () => library.changes().map(({ kind }) => kind)
    beforeEach(async () => {
      library.putProject('Edge')
      library.putProject('Other')
      await showMenu()
    })

    it('the same project', async () => {
      await series(...Array.from({ length: 3 }, () => () => item('Edge')))
      expect(kinds()).toEqual(['member', 'member', 'member'])
      expect(item('Edge')).toBeChecked()
    })

    it('not after “save” or “cancel”, also not the third one', async () => {
      const edge = () => item('Edge')
      await user.click(createEntry())
      await user.type(field(), 'Alpha')
      await series(() => button(projectCopy.save), edge, edge)
      expect(kinds()).toEqual(['create-project'])
      await user.click(createEntry())
      await series(() => button(projectCopy.cancel), edge, edge)
      expect(kinds()).toEqual(['create-project'])
      // A click of its own is taken again.
      await series(edge)
      expect(kinds()).toEqual(['create-project', 'member'])
    })

    it('not when the menu belongs to another paper meanwhile', async () => {
      const other = workRef(arxivKey('2612.00002'))
      await act(async () => {
        view.services.library.request([other.key])
        await flush()
      })
      fireEvent.click(item('Edge'), { detail: 1 })
      await act(flush)
      view.rerender(menuOf(other))
      fireEvent.click(item('Edge'), { detail: 2 })
      await act(flush)
      expect(library.changes()).toMatchObject([{ kind: 'member', key: PAPER }])
    })

    it('not after another project, and not after a click that is not here', async () => {
      await series(
        () => item('Edge'),
        () => item('Other'),
        () => item('Other')
      )
      expect(kinds()).toEqual(['member'])
      await user.click(button('open'))
      await user.click(button('open'))
      fireEvent.click(item('Other'), { detail: 2 })
      await act(flush)
      expect(kinds()).toEqual(['member'])
    })
  })

  it('switches once while a key stays down', async () => {
    library.putProject('Edge')
    await showMenu()
    await user.keyboard('{Enter>5/}')
    await act(flush)
    expect(library.change.count).toBe(1)
  })

  it('has room for a limited number of projects', async () => {
    const all = Array.from({ length: LIBRARY_WORK_PROJECTS_MAX }, (_, at) =>
      library.putProject(`P${String(at).padStart(3, '0')}`)
    )
    library.putProject('Z')
    library.put(PAPER, { projectIds: all.map(({ id }) => id) })
    await showMenu()
    expect(menu().getByRole('menuitemcheckbox', { name: 'Z' })).toBeDisabled()
    expect(createEntry()).toBeDisabled()
    expect(menu().getByText(projectCopy.full)).toBeVisible()
    await user.click(menu().getByRole('menuitemcheckbox', { name: 'P000' }))
    await act(flush)
    expect(menu().getByRole('menuitemcheckbox', { name: 'Z' })).toBeEnabled()
    expect(menu().queryByText(projectCopy.full)).toBeNull()
  })

  it('asks to restore a dismissed paper first', async () => {
    library.putProject('Edge')
    library.put(PAPER, { marks: { dismissed: true } })
    await showMenu()
    expect(menu().getByRole('menuitemcheckbox')).toBeDisabled()
    expect(createEntry()).toBeDisabled()
    expect(menu().getByText(readerCopy.restoreFirst)).toBeVisible()
  })

  it('changes nothing while nobody knows where the paper belongs', async () => {
    library.putProject('Edge')
    library.states.auto = refuse
    await showMenu()
    expect(menu().getByRole('menuitem', { name: 'Edge' })).toBeDisabled()
    expect(createEntry()).toBeDisabled()
    library.states.auto = (keys) => library.reply(keys.map(library.stateOf))
    await user.click(menu().getByRole('menuitem', { name: projectCopy.retry }))
    await act(flush)
    expect(menu().getByRole('menuitemcheckbox', { name: 'Edge' })).toBeEnabled()
    expect(createEntry()).toBeEnabled()
    // The entry “retry” is gone, and the focus stays in the menu.
    expect(screen.getByRole('menu')).toContainElement(document.activeElement as HTMLElement)
  })
})

describe('N1: projects that were not read', () => {
  it('are not called none, and are read again from the list and from the menu', async () => {
    library.putProject('Edge')
    library.projects.auto = refuse
    await showNarrow()
    expect(menu().getByText(projectCopy.unknown)).toBeVisible()
    expect(screen.getByRole('menu', { name: projectCopy.projects })).toHaveTextContent(
      projectCopy.projects
    )
    expect(screen.queryByText(projectCopy.none)).toBeNull()
    await user.click(menu().getByRole('menuitem', { name: projectCopy.retry }))
    await act(flush)
    expect(screen.getAllByText(projectCopy.unknown)).toHaveLength(2)
    library.projects.auto = () => library.reply(library.projectList())
    await user.click(button(projectCopy.retry))
    await act(flush)
    expect(screen.queryByText(projectCopy.unknown)).toBeNull()
    expect(button('Edge')).toBeVisible()
  })

  it('stay on screen with a warning when only a later read failed', async () => {
    library.putProject('Edge')
    await showNav()
    library.projects.auto = refuse
    // Another source of the reports: everything is read again, and old values stay.
    await act(async () => {
      view.services.library.sourceChanged()
      await flush()
    })
    expect(button('Edge')).toBeVisible()
    expect(screen.getByText(projectCopy.mayBeOld)).toBeVisible()
    expect(button(projectCopy.retry)).toBeVisible()
  })

  it('are none only when the library says so', async () => {
    await showNav()
    expect(screen.getByText(projectCopy.none)).toBeVisible()
  })

  it.each([
    ['busy', true],
    ['newer', false]
  ] as const)('of a library that failed as %s: repeat %s', async (problem, canRetry) => {
    library.fail(problem)
    await showNarrow()
    expect(button(projectCopy.create)).toBeDisabled()
    expect(createEntry()).toBeDisabled()
    expect(screen.getAllByText(libraryCopy.notReady)).toHaveLength(2)
    expect(screen.queryByRole('button', { name: projectCopy.retry }) !== null).toBe(canRetry)
    expect(menu().queryByRole('menuitem', { name: projectCopy.retry }) !== null).toBe(canRetry)
  })
})

describe('the narrow menu', () => {
  it('has the filled icon only for the project on screen', async () => {
    library.putProject('Edge')
    const { id } = library.putProject('Other')
    await show(<ProjectNav current={id} onOpen={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: projectCopy.projects }))
    const icon = (name: string) =>
      menu().getByRole('menuitem', { name }).querySelector('path')!.getAttribute('d')
    expect(icon('Other')).toBe(ICON_PATHS.folder_fill1)
    expect(icon('Edge')).toBe(ICON_PATHS.folder)
  })
})

describe('the focus that comes back to a menu', () => {
  let scrolled: number
  /** The test environment has no layout, so the places come from here: the menu is 100 to 300. */
  const layOut = (list: HTMLElement, newest: number) => {
    scrolled = 0
    Object.defineProperty(list, 'scrollTop', {
      get: () => scrolled,
      set: (value: number) => {
        scrolled = value
      }
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this === list) return new DOMRect(0, 100, 200, 200)
      return new DOMRect(0, this.textContent === 'Edge' ? newest : 200, 200, 40)
    })
  }
  afterEach(() => vi.restoreAllMocks())

  it.each([
    ['below', 500, 244],
    ['above', -300, -404],
    ['inside', 200, 0]
  ])('scrolls only that menu to a new project, from %s', async (_name, newest, moved) => {
    await showMenu()
    await user.click(createEntry())
    layOut(screen.getByRole('menu'), newest)
    await user.type(field(), 'Edge{Enter}')
    await act(flush)
    expect(menu().getByRole('menuitemcheckbox', { name: 'Edge' })).toHaveFocus()
    expect(scrolled).toBe(moved)
  })

  it('does not scroll when no entry can take it, but only the menu itself', async () => {
    await showMenu()
    layOut(screen.getByRole('menu'), 200)
    library.fail('newer')
    await again()
    expect(screen.getByRole('menu')).toHaveFocus()
    expect(scrolled).toBe(0)
  })
})

describe('the page of a project', () => {
  it('has the number of all its works, and nothing while that is unknown', async () => {
    const { id } = library.putProject('Edge')
    library.list.auto = null
    await show(<ProjectPage projectId={id} />)
    const count = document.querySelector('.tr-project-count')!
    expect(count).toBeEmptyDOMElement()
    library.put(arxivKey('2612.00001'), { projectIds: [id] })
    library.list.last.reply(
      library.reply({
        entries: [library.entryOf(arxivKey('2612.00001'))],
        total: 1,
        others: 0,
        next: null,
        wikiReadable: true
      })
    )
    await act(flush)
    expect(count).toHaveTextContent(/^1 /u)
    expect(library.list.count).toBe(1)
  })

  it('counts papers only when all of its works are papers', () => {
    expect(projectCopy.count({ total: 3, kind: 'papers' })).toBe('3 篇论文')
    expect(projectCopy.count({ total: 3, kind: 'mixed' })).toBe('3 项内容')
    expect(projectCopy.count({ total: null, kind: 'unknown' })).toBe('')
  })

  it('ends another name with Escape only there, and has its long name as text', async () => {
    const { id } = library.putProject(LONG)
    await show(<ProjectPage projectId={id} />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(LONG)
    expect(screen.getByRole('heading', { level: 1 })).toHaveAttribute('title', LONG)
    await user.click(button(projectCopy.more))
    await user.click(menu().getByRole('menuitem', { name: projectCopy.rename }))
    expect(field()).toHaveValue(LONG)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(button(projectCopy.more)).toHaveFocus()
    expect(document.querySelector('b')).toBeNull()
  })

  it('changes nothing while the library is not ready', async () => {
    const { id } = library.putProject('Edge')
    await show(<ProjectPage projectId={id} />)
    await user.click(button(projectCopy.more))
    await user.click(menu().getByRole('menuitem', { name: projectCopy.rename }))
    library.fail()
    await again()
    expect(button(projectCopy.more)).toBeDisabled()
    expect(button(projectCopy.save)).toBeDisabled()
    await user.type(field(), 'New{Enter}')
    expect(library.change.count).toBe(0)
  })
})
