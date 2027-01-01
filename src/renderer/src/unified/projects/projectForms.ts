import {
  isLibraryProjectName,
  type LibraryChange,
  type OnWork,
  type Project,
  type WorkKey
} from '../../../../shared/library'
import { surfaceOf } from '../app/navigator'
import { refusalText } from '../app/libraryResults'
import { Published, type Observable } from '../app/observable'
import type { AppServices } from '../app/services'
import { projectCopy } from '../copy/projects'
import { libraryCopy } from '../copy/common'

/**
 * What the user is doing with a project: a name in the navigation, a name in the menu of a work,
 * another name on the page of a project, or the question before a project is deleted.
 */
export type FormPlace = 'navigation' | `work:${WorkKey}` | `project:${string}` | `delete:${string}`

/** Gives the words of the language in which it is shown. */
type Problem = () => string

export interface ProjectForm {
  readonly name: string
  /** False while the field has only what it began with. */
  readonly typed: boolean
  /** One write at a time. The name cannot be changed meanwhile. */
  readonly busy: boolean
  /** Why the name was not stored, until it changes. */
  readonly problem: Problem | null
}

/** The open fields. A name outlives the menu or the page around it until the user ends it. */
export interface ProjectForms extends Observable<ReadonlyMap<FormPlace, ProjectForm>> {
  readonly of: (place: FormPlace) => ProjectForm | null
  /** Does nothing to a field that is open. */
  readonly open: (place: FormPlace, name?: string) => void
  readonly change: (place: FormPlace, name: string) => void
  /** Drops the name. A write that is on its way keeps the field open. */
  readonly close: (place: FormPlace) => void
  /** The focus went elsewhere: ends a field without a name of the user. */
  readonly leave: (place: FormPlace) => void
  /** An element that shows this field, until the returned function is called. */
  readonly watch: (place: FormPlace, element: Element) => () => void
  /** `onStored` gets the number of the project before the field goes away. */
  readonly create: (
    place: 'navigation' | `work:${WorkKey}`,
    first: OnWork | null,
    onStored?: (projectId: string) => void
  ) => Promise<void>
  /** These two wait for each other: while one is on its way, the other does nothing. */
  readonly rename: (projectId: string) => Promise<void>
  /** `asked` is the project as the question named it. With another name now, nothing is deleted. */
  readonly remove: (asked: Project) => Promise<void>
}

type Creation = Extract<LibraryChange, { kind: 'create-project' }>
/** `messageId` is the last message that said so. It is null while only the field has said it. */
interface UnknownCreation {
  readonly change: Creation
  readonly messageId: number | null
}

const NEW: ProjectForm = { name: '', typed: false, busy: false, problem: null }
const isBlank = ({ name }: ProjectForm): boolean => name.trim() === ''

/** Why this name cannot be sent; the library decides about everything else. */
export function nameProblem(typed: string): Problem | null {
  const name = typed.trim()
  if (name === '') return () => projectCopy.blank
  if (/[\p{Cc}\p{Cf}\p{Cs}]/u.test(name)) return () => projectCopy.badCharacter
  return isLibraryProjectName(name) ? null : () => libraryCopy.refused.nameLimit
}

class DefaultProjectForms implements ProjectForms {
  private readonly published = new Published<ReadonlyMap<FormPlace, ProjectForm>>(new Map())
  readonly subscribe = this.published.subscribe
  readonly getSnapshot = this.published.getSnapshot
  private readonly elements = new Map<FormPlace, Set<Element>>()
  /**
   * The creations of each open field of which nobody knows whether they are stored. The same name
   * and first work are then sent with the same number, so they are stored at most once, also when
   * the user tried another name in between.
   */
  private readonly unknown = new Map<FormPlace, readonly UnknownCreation[]>()

  constructor(private readonly services: AppServices) {}

  readonly of = (place: FormPlace): ProjectForm | null => this.getSnapshot().get(place) ?? null

  readonly open = (place: FormPlace, name = ''): void => {
    if (!this.of(place)) this.put(place, { ...NEW, name })
  }

  readonly change = (place: FormPlace, name: string): void => {
    const form = this.of(place)
    if (form && !form.busy) this.put(place, { ...form, name, typed: true, problem: null })
  }

  readonly close = (place: FormPlace): void => {
    if (this.of(place)?.busy) return
    this.unknown.delete(place)
    this.put(place, null)
  }

  readonly leave = (place: FormPlace): void => {
    const form = this.of(place)
    if (form && (!form.typed || isBlank(form))) this.close(place)
  }

  readonly watch = (place: FormPlace, element: Element): (() => void) => {
    const shown = this.elements.get(place) ?? new Set()
    this.elements.set(place, shown.add(element))
    return () => {
      shown.delete(element)
      // Another element can take its place in the same step.
      queueMicrotask(() => {
        // The wide and the narrow navigation are both in the document, but one of them is hidden.
        if (!this.isShown(place)) this.leave(place)
      })
    }
  }

  readonly create: ProjectForms['create'] = async (place, first, onStored) => {
    const { library, shell } = this.services
    const begun = this.begin(place)
    if (!begun) return
    const { name, action } = begun
    const unknown = this.unknown.get(place) ?? []
    const last = unknown.find(
      ({ change: one }) => one.name === name && one.first?.key === first?.key
    )
    const change: Creation = last?.change ?? {
      kind: 'create-project',
      projectId: crypto.randomUUID(),
      name,
      first: first && { key: first.key, origin: first.origin }
    }
    const result = await library.change(change)
    const others = unknown.filter((one) => one !== last)
    // After a lost reply a later failure proves nothing: the first request can be stored.
    if (result === 'unknown' || (last && result.result === 'failed')) {
      const messageId =
        this.fail(place, () => libraryCopy.unknownAddition, action) ?? last?.messageId ?? null
      this.unknown.set(place, [...others, { change, messageId }])
      return
    }
    this.unknown.set(place, others)
    if (result.result === 'done') {
      this.unknown.delete(place)
      // It is known now. A message of anything else stays.
      const { message } = shell.getSnapshot()
      if (message && message.id === last?.messageId) shell.closeMessage()
      onStored?.(change.projectId)
      this.put(place, null)
    } else if (result.result === 'failed') this.fail(place, () => libraryCopy.notSaved, action)
    else this.fail(place, () => refusalText(change, result) ?? libraryCopy.notSaved, action)
  }

  readonly rename = async (projectId: string): Promise<void> => {
    const place = `project:${projectId}` as const
    if (this.of(`delete:${projectId}`)?.busy) return
    const begun = this.begin(place)
    if (!begun) return
    const { name, action } = begun
    const change = { kind: 'rename-project', projectId, name } as const
    const result = await this.services.library.change(change)
    if (result === 'unknown') this.fail(place, () => libraryCopy.unknown, action)
    else if (result.result === 'failed') this.fail(place, () => libraryCopy.notSaved, action)
    else {
      // It has this name already, so there is nothing to say.
      if (result.result === 'done' || refusalText(change, result) === null) this.put(place, null)
      else this.fail(place, () => refusalText(change, result) ?? libraryCopy.notSaved, action)
    }
  }

  readonly remove = async (asked: Project): Promise<void> => {
    const { id: projectId } = asked
    const { library, shell, beginAction, notify } = this.services
    const place = `delete:${projectId}` as const
    const form = this.of(place) ?? NEW
    if (form.busy || this.of(`project:${projectId}`)?.busy || this.isPaused) return
    const action = beginAction()
    this.put(place, { ...form, busy: true, problem: null })
    const result = await library.deleteProject(asked)
    if (result === 'renamed') {
      this.put(place, null)
      const now = library.getSnapshot().projects?.find(({ id }) => id === projectId)
      // The question on screen follows the name by itself.
      if (now && !this.isShown(place))
        notify({ text: () => projectCopy.notRemoved(now.name) }, action)
      return
    }
    if (result === 'unverified' || result === 'unknown') {
      const problem = () => (result === 'unknown' ? libraryCopy.unknown : projectCopy.unverified)
      this.fail(place, problem, action)
      return
    }
    if (
      result.result === 'failed' ||
      (result.result === 'refused' && result.reason !== 'missing')
    ) {
      this.fail(place, () => libraryCopy.notSaved, action)
      return
    }
    this.put(place, null)
    if (result.result === 'refused')
      notify({ text: () => libraryCopy.refused.missingProject }, action)
    if (this.isShown(place)) shell.closeDialog()
    const now = shell.getSnapshot()
    // Somebody who has gone to another page or opened a record stays there.
    if (surfaceOf(now) === 'project' && now.projectId === projectId) shell.openPage('library')
  }

  private get isPaused(): boolean {
    return this.services.failedReadings.pause.getSnapshot().isOn
  }

  /** Null when nothing may be sent. */
  private begin(place: FormPlace): { readonly name: string; readonly action: number } | null {
    const form = this.of(place)
    if (!form || form.busy || this.isPaused) return null
    const problem = nameProblem(form.name)
    this.put(place, { ...form, busy: problem === null, problem })
    return problem === null ? { name: form.name.trim(), action: this.services.beginAction() } : null
  }

  /**
   * The reason stays at the field, also for the next time that the field is seen. The number of the
   * message, when nobody sees the field and nothing newer has a message.
   */
  private fail(place: FormPlace, problem: Problem, action: number): number | null {
    const form = this.of(place)
    if (form) this.put(place, { ...form, busy: false, problem })
    if (this.isShown(place)) return null
    const { shell, notify } = this.services
    const isTold = notify({ text: problem }, action)
    this.leave(place)
    return isTold ? (shell.getSnapshot().message?.id ?? null) : null
  }

  private isShown(place: FormPlace): boolean {
    return [...(this.elements.get(place) ?? [])].some(isVisible)
  }

  private put(place: FormPlace, form: ProjectForm | null): void {
    const forms = new Map(this.getSnapshot())
    if (form) forms.set(place, form)
    else if (!forms.delete(place)) return
    this.published.publish(forms)
  }
}

/** A narrow window and a hidden page keep their elements in the document. */
const isVisible = (element: Element): boolean =>
  // The test environment has no layout and no such method.
  element.isConnected &&
  ((element as Partial<Pick<Element, 'checkVisibility'>>).checkVisibility?.call(element) ?? true)

const known = new WeakMap<AppServices, ProjectForms>()

/** One for each application, so that every place shows the same names. */
export function projectForms(services: AppServices): ProjectForms {
  const forms = known.get(services) ?? new DefaultProjectForms(services)
  known.set(services, forms)
  return forms
}
