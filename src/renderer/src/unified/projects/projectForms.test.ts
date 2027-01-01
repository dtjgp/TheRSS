import { beforeEach, describe, expect, it } from 'vitest'
import type { LibraryChange, Project } from '../../../../shared/library'
import { arxivKey, type FakeLibrary } from '../app/fakeLibrary.testSupport'
import { workRef } from '../app/library.testSupport'
import { createServices, type AppServices } from '../app/services'
import { fakeApi } from '../app/services.testSupport'
import { projectCopy } from '../copy/projects'
import { libraryCopy } from '../copy/common'
import { textOf } from '../copy/language'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { nameProblem, projectForms, type ProjectForms } from './projectForms'

/** The names that are typed and the writes that they become, without a component. */

const PAPER = arxivKey('2612.24109')
const NAV = 'navigation'
const { unknownAddition, notSaved, refused, deletedLater } = libraryCopy

let library: FakeLibrary
let services: AppServices
let forms: ProjectForms
const form = (place: Parameters<ProjectForms['of']>[0] = NAV) => forms.of(place)
const texts = () => {
  const { message } = services.shell.getSnapshot()
  return message ? textOf(message.text) : undefined
}
const names = () => [...library.projectNames.values()]
const sent = () => library.changes() as Extract<LibraryChange, { kind: 'create-project' }>[]
const commits = () => {
  library.change.auto = (change) => library.commit(change)
}
const loses = () => {
  library.change.auto = (change) => {
    library.commit(change)
    return refuse()
  }
}
const canRead = (isPossible: boolean) => {
  library.projects.auto = isPossible ? () => library.reply(library.projectList()) : refuse
}
const type = (name: string) => {
  forms.open(NAV)
  forms.change(NAV, name)
}
/** A field on screen, without a browser. */
const shown = (place: Parameters<ProjectForms['of']>[0]) =>
  forms.watch(place, { isConnected: true } as Element)

beforeEach(async () => {
  const reader = new FakeReader()
  library = reader.library
  services = createServices(fakeApi(reader))
  forms = projectForms(services)
  services.library.start()
  services.library.request([PAPER])
  await flush()
})

describe('a name', () => {
  it.each([
    ['', projectCopy.blank],
    ['  ', projectCopy.blank],
    ['x'.repeat(121), refused.nameLimit],
    ['one\u0007two', projectCopy.badCharacter],
    ['one\u200btwo', projectCopy.badCharacter],
    [`  ${'x'.repeat(120)} `, null],
    ['<b>边缘推理</b>', null]
  ])('%j is checked before it is sent', async (name, problem) => {
    expect(nameProblem(name)?.() ?? null).toBe(problem)
    if (problem === null) return
    type(name)
    await forms.create(NAV, null)
    expect(library.change.count).toBe(0)
    expect(form()?.problem?.()).toBe(problem)
  })

  it('is stored without the spaces around it', async () => {
    type('  Edge ')
    await forms.create(NAV, null)
    expect(names()).toEqual(['Edge'])
    expect(form()).toBeNull()
  })
})

describe('a new project', () => {
  it('is saved once, also when it is asked for again while it is on its way', async () => {
    library.change.auto = null
    type('Edge')
    const first = forms.create(NAV, null)
    expect(form()).toMatchObject({ busy: true, problem: null })
    void forms.create(NAV, null)
    forms.change(NAV, 'Other')
    forms.close(NAV)
    expect(form()).toMatchObject({ name: 'Edge', busy: true })
    library.finishChange()
    await first
    expect(library.change.count).toBe(1)
    expect(form()).toBeNull()
  })

  it('stays unknown until “done” or “refused”, whatever fails after a lost reply', async () => {
    loses()
    canRead(false)
    shown(NAV)
    type('Edge')
    await forms.create(NAV, null)
    expect(form()?.busy).toBe(false)
    expect(form()?.problem?.()).toBe(unknownAddition)

    // A certain failure of the second request says nothing about the first one.
    library.change.auto = () => library.reply({ result: 'failed', problem: 'busy' })
    await forms.create(NAV, null)
    expect(form()?.problem?.()).toBe(unknownAddition)

    commits()
    canRead(true)
    await forms.create(NAV, null)
    expect(form()).toBeNull()
    expect(new Set(sent().map(({ projectId }) => projectId)).size).toBe(1)
    expect(names()).toEqual(['Edge'])
  })

  it('gets a new number after a certain failure, another name or a closed field', async () => {
    const number = () => sent().at(-1)!.projectId
    library.change.auto = () => library.reply({ result: 'failed', problem: 'busy' })
    type('Edge')
    await forms.create(NAV, null)
    const failed = number()
    expect(form()?.problem?.()).toBe(notSaved)

    loses()
    canRead(false)
    await forms.create(NAV, null)
    const lost = number()
    expect(lost).not.toBe(failed)

    forms.change(NAV, 'Other')
    expect(form()?.problem).toBeNull()
    await forms.create(NAV, null)
    const other = number()
    expect(other).not.toBe(lost)

    forms.close(NAV)
    type('Other')
    await forms.create(NAV, null)
    expect(number()).not.toBe(other)
  })

  describe('after a lost reply, in the same field', () => {
    const lost = async (name = 'One') => {
      loses()
      canRead(false)
      shown(NAV)
      type(name)
      await forms.create(NAV, null)
      expect(form()?.problem?.()).toBe(unknownAddition)
      commits()
      canRead(true)
    }
    const createAs = async (name: string) => {
      forms.open(NAV)
      forms.change(NAV, name)
      await forms.create(NAV, null)
      return sent().at(-1)!.projectId
    }

    it('keeps its number for the first name while another name fails or is refused', async () => {
      library.putProject('Used')
      await lost()
      const { projectId } = sent()[0]!
      library.change.auto = () => library.reply({ result: 'failed', problem: 'busy' })
      expect(await createAs('Two')).not.toBe(projectId)
      expect(form()?.problem?.()).toBe(notSaved)
      commits()
      expect(await createAs('Used')).not.toBe(projectId)
      expect(form()?.problem?.()).toBe(refused.duplicate)
      expect(await createAs(' One ')).toBe(projectId)
      expect(form()).toBeNull()
      expect(names()).toEqual(['Used', 'One'])
    })

    it('keeps the numbers of several names', async () => {
      await lost('One')
      await lost('Two')
      const [one, two] = sent().map(({ projectId }) => projectId)
      library.change.auto = () => library.reply({ result: 'failed', problem: 'busy' })
      expect(await createAs('One')).toBe(one)
      expect(form()?.problem?.()).toBe(unknownAddition)
      expect(await createAs('Two')).toBe(two)
      expect(form()?.problem?.()).toBe(unknownAddition)
      commits()
      expect(await createAs('One')).toBe(one)
      expect(names()).toEqual(['One', 'Two'])
    })

    it.each(['stored', 'canceled'])('forgets all of them when the field is %s', async (end) => {
      await lost()
      const { projectId } = sent()[0]!
      if (end === 'canceled') forms.close(NAV)
      else await createAs('Two')
      expect(form()).toBeNull()
      expect(await createAs('One')).not.toBe(projectId)
      expect(form()?.problem?.()).toBe(refused.duplicate)
    })

    it('forgets the number of a name that was refused', async () => {
      loses()
      canRead(false)
      type('One')
      await forms.create(NAV, null)
      const { projectId } = sent()[0]!
      library.change.auto = () =>
        library.reply({
          result: 'refused',
          reason: 'conflict',
          works: [],
          projects: library.projectList(),
          notes: null
        })
      expect(await createAs('One')).toBe(projectId)
      expect(await createAs('One')).not.toBe(projectId)
    })

    it('shows the name that the project has now, and says nothing', async () => {
      await lost()
      const { projectId } = sent()[0]!
      library.changeOutside(() =>
        library.commit({ kind: 'rename-project', projectId, name: 'Renamed' })
      )
      await createAs('One')
      expect(form()).toBeNull()
      expect(names()).toEqual(['Renamed'])
      expect(services.library.getSnapshot().projects).toMatchObject([{ name: 'Renamed' }])
      expect(services.shell.getSnapshot().message).toBeNull()
    })

    it('leaves the message of another project with the name that was typed', async () => {
      await lost()
      const { projectId } = sent()[0]!
      await services.library.change({ kind: 'rename-project', projectId, name: 'Renamed' })
      const place = `work:${PAPER}` as const
      forms.open(place)
      forms.change(place, 'One')
      await forms.create(place, workRef(PAPER))
      const { message } = services.shell.getSnapshot()
      expect(texts()).toBe(libraryCopy.projectCreated('One'))
      expect(message?.undo).not.toBeNull()
      expect(await createAs('One')).toBe(projectId)
      expect(services.shell.getSnapshot().message).toBe(message)
    })

    describe('and another creation at the same time', () => {
      const place = `work:${PAPER}` as const
      const other = (name: string) => {
        forms.open(place)
        forms.change(place, name)
        return forms.create(place, workRef(PAPER))
      }
      const command = async () => {
        await services.undo.run()
        await flush()
      }
      /** The first creation waits for its second receipt, and its project has another name. */
      const retryLate = async () => {
        await lost()
        const { projectId } = sent()[0]!
        library.changeOutside(() =>
          library.commit({ kind: 'rename-project', projectId, name: 'Renamed' })
        )
        services.library.focused()
        await flush()
        library.change.auto = null
        const saving = createAs('One')
        await flush()
        const receipt = library.commit(library.change.last.args)
        return { saving, retry: library.change.last, receipt }
      }

      it('that has its name and ends first keeps its message', async () => {
        const { saving, retry, receipt } = await retryLate()
        // Its receipt is lost, so its message has no undo.
        loses()
        await other('One')
        const { message } = services.shell.getSnapshot()
        expect([texts(), message?.undo]).toEqual([libraryCopy.projectCreated('One'), null])
        retry.reply(receipt)
        await saving
        expect(services.shell.getSnapshot().message).toBe(message)
      })

      it('that has its name and an undo keeps both', async () => {
        const { saving, retry, receipt } = await retryLate()
        commits()
        await other('One')
        const { message } = services.shell.getSnapshot()
        expect(message?.undo).not.toBeNull()
        retry.reply(receipt)
        await saving
        expect(services.shell.getSnapshot().message).toBe(message)
        await command()
        expect(names()).toEqual(['Renamed'])
      })

      it('that ends last has its message and its undo', async () => {
        const { saving, retry, receipt } = await retryLate()
        const adding = other('Two')
        await flush()
        const newer = library.change.last
        const stored = library.commit(newer.args)
        retry.reply(receipt)
        await saving
        expect(services.shell.getSnapshot().message).toBeNull()
        newer.reply(stored)
        await adding
        expect(texts()).toBe(libraryCopy.projectCreated('Two'))
        expect(services.shell.getSnapshot().message?.undo).not.toBeNull()
        await command()
        expect(names()).toEqual(['Renamed'])
      })
    })

    it('says nothing about it when something newer has a message', async () => {
      await lost()
      const { projectId } = sent()[0]!
      library.changeOutside(() =>
        library.commit({ kind: 'rename-project', projectId, name: 'Renamed' })
      )
      library.change.auto = null
      const saving = createAs('One')
      await flush()
      services.notify({ text: () => 'newer' })
      library.finishChange()
      await saving
      expect(texts()).toBe('newer')
    })
  })

  it('says that it was removed again, and gives the field back', async () => {
    loses()
    canRead(false)
    type('Edge')
    await forms.create(NAV, null)
    commits()
    canRead(true)
    library.commit({ kind: 'delete-project', projectId: sent()[0]!.projectId })
    await forms.create(NAV, null)
    expect(form()).toBeNull()
    expect(texts()).toBe(deletedLater)
  })

  it('and its first paper are one write, and each paper has a field of its own', async () => {
    const work = workRef(PAPER)
    const place = `work:${PAPER}` as const
    type('Not sent')
    forms.open(place)
    forms.change(place, 'Edge')
    await forms.create(place, work)
    expect(sent()).toMatchObject([
      { name: 'Edge', first: { key: PAPER, origin: { kind: 'work' } } }
    ])
    expect(sent()[0]!.first).not.toHaveProperty('label')
    expect(library.stateOf(PAPER).projectIds).toEqual([sent()[0]!.projectId])
    expect(form(place)).toBeNull()
    expect(form()?.name).toBe('Not sent')
  })
})

describe('the message of a creation whose field nobody sees', () => {
  const current = () => services.shell.getSnapshot().message
  /** Its receipt is lost, and its message says that nobody knows whether it is stored. */
  const lose = async () => {
    loses()
    canRead(false)
    type('One')
    await forms.create(NAV, null)
    expect(texts()).toBe(unknownAddition)
    commits()
    canRead(true)
  }
  const saveAgain = async () => {
    await forms.create(NAV, null)
    expect(form()).toBeNull()
    expect(names()).toEqual(['One'])
    expect(new Set(sent().map(({ projectId }) => projectId)).size).toBe(1)
  }

  it('goes away when the same creation is stored, and nothing else is said', async () => {
    await lose()
    const told: (string | undefined)[] = []
    services.shell.subscribe(() => told.push(texts()))
    shown(NAV)
    await saveAgain()
    expect(current()).toBeNull()
    expect(told.filter(Boolean)).toEqual([])
  })

  it('goes away also when the second try failed beside the field', async () => {
    await lose()
    const message = current()
    shown(NAV)
    library.change.auto = () => library.reply({ result: 'failed', problem: 'busy' })
    await forms.create(NAV, null)
    expect(form()?.problem?.()).toBe(unknownAddition)
    expect(current()).toBe(message)
    commits()
    await saveAgain()
    expect(current()).toBeNull()
  })

  it.each([notSaved, unknownAddition])('leaves “%s” of a newer action', async (text) => {
    await lose()
    services.notify({ text: () => text })
    const message = current()
    shown(NAV)
    await saveAgain()
    expect(current()).toBe(message)
  })

  it('leaves the one that a newer creation in another place has', async () => {
    await lose()
    const place = `work:${PAPER}` as const
    loses()
    canRead(false)
    forms.open(place)
    forms.change(place, 'Two')
    await forms.create(place, workRef(PAPER))
    const message = current()
    expect(textOf(message!.text)).toBe(unknownAddition)
    commits()
    canRead(true)
    shown(NAV)
    await forms.create(NAV, null)
    expect(form()).toBeNull()
    expect(current()).toBe(message)
  })
})

describe('where a problem is told', () => {
  const same = async () => {
    library.putProject('edge')
    type('Edge')
    await forms.create(NAV, null)
  }

  it('is beside the field when that is on screen', async () => {
    shown(NAV)
    await same()
    expect(form()?.problem?.()).toBe(refused.duplicate)
    expect(texts()).toBeUndefined()
  })

  it('is the message bar when nobody sees the field, which keeps the name', async () => {
    shown(NAV)()
    await same()
    expect(texts()).toBe(refused.duplicate)
    expect(form()?.name).toBe('Edge')
    expect(form()?.problem?.()).toBe(refused.duplicate)
  })

  it('is only the field when something newer has a message', async () => {
    library.change.auto = null
    type('Edge')
    const saving = forms.create(NAV, null)
    services.notify({ text: () => 'newer' })
    library.change.last.reply(library.reply({ result: 'failed', problem: 'storage' }))
    await saving
    expect(texts()).toBe('newer')
    expect(form()?.problem?.()).toBe(notSaved)
  })
})

describe('leaving a field', () => {
  it('ends it when nothing was typed, and keeps what was typed', () => {
    forms.open(NAV)
    forms.leave(NAV)
    expect(form()).toBeNull()
    type('  ')
    forms.leave(NAV)
    expect(form()).toBeNull()
    type('Edge')
    forms.leave(NAV)
    expect(form()?.name).toBe('Edge')
  })

  it('also happens when its last element goes away for good', async () => {
    forms.open(NAV)
    const [one, two] = [shown(NAV), shown(NAV)]
    one()
    await flush()
    expect(form()).not.toBeNull()
    two()
    // React does this once in development, and the field stays.
    const again = shown(NAV)
    await flush()
    expect(form()).not.toBeNull()
    again()
    await flush()
    expect(form()).toBeNull()
  })

  it('does not reset a field that is open already', () => {
    type('Edge')
    forms.open(NAV)
    expect(form()?.name).toBe('Edge')
  })
})

describe('another name', () => {
  let project: Project
  const place = () => `project:${project.id}` as const
  beforeEach(async () => {
    project = library.putProject('Edge')
    library.putProject('Other')
    services.library.start()
    await flush()
    forms.open(place(), project.name)
  })

  it('starts with the old one, and the same name changes nothing', async () => {
    expect(form(place())).toMatchObject({ name: 'Edge', typed: false })
    await forms.rename(project.id)
    expect(form(place())).toBeNull()
    expect(texts()).toBeUndefined()
  })

  it.each([
    ['OTHER', refused.duplicate],
    ['x'.repeat(121), refused.nameLimit]
  ])('is refused as %s', async (name, problem) => {
    forms.change(place(), name)
    await forms.rename(project.id)
    expect(form(place())?.problem?.()).toBe(problem)
    expect(names()).toEqual(['Edge', 'Other'])
  })

  it('that nobody can confirm asks for another read', async () => {
    loses()
    canRead(false)
    shown(place())
    forms.change(place(), 'New')
    await forms.rename(project.id)
    expect(form(place())?.problem?.()).toBe(libraryCopy.unknown)
  })
})

describe('another name and the deletion of one project', () => {
  let one: Project
  let other: Project
  beforeEach(async () => {
    ;[one, other] = [library.putProject('One'), library.putProject('Other')]
    services.library.start()
    await flush()
    for (const { id, name } of [one, other]) {
      forms.open(`project:${id}`, name)
      forms.change(`project:${id}`, `${name} 2`)
    }
    library.change.auto = null
  })

  it('do not overlap when the name is first', async () => {
    const saving = forms.rename(one.id)
    void forms.remove(one)
    await flush()
    expect(form(`delete:${one.id}`)).toBeNull()
    expect(library.changes().map(({ kind }) => kind)).toEqual(['rename-project'])
    // Another project does not wait.
    const removing = forms.remove(other)
    await flush()
    expect(library.changes()).toHaveLength(2)
    library.finishChange(0)
    library.finishChange(1)
    await Promise.all([saving, removing])
    expect(names()).toEqual(['One 2'])
    commits()
    await forms.remove({ ...one, name: 'One 2' })
    expect(names()).toEqual([])
  })

  it('do not overlap when the deletion is first', async () => {
    const removing = forms.remove(one)
    void forms.rename(one.id)
    await flush()
    expect(form(`project:${one.id}`)).toMatchObject({ busy: false, name: 'One 2' })
    expect(library.changes().map(({ kind }) => kind)).toEqual(['delete-project'])
    const saving = forms.rename(other.id)
    expect(library.changes()).toHaveLength(2)
    library.change.calls[0]!.reply(library.reply({ result: 'failed', problem: 'busy' }))
    library.finishChange(1)
    await Promise.all([saving, removing])
    commits()
    // The deletion failed, so the name can be saved now.
    await forms.rename(one.id)
    expect(names()).toEqual(['One 2', 'Other 2'])
  })
})

it('belongs to one application', () => {
  expect(projectForms(services)).toBe(forms)
  expect(projectForms(createServices(fakeApi()))).not.toBe(forms)
})
