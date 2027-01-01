import type { Page } from '@playwright/test'
import type { FakeLibrary } from '../../src/renderer/src/unified/app/fakeLibrary.testSupport'
import type { LibraryApi, LibraryChange, LibraryEntry, Reply } from '../../src/shared/library'

/**
 * Sends the same requests to the application and to the stand-in of the page tests, and gives what
 * a page can see of both replies in the same form.
 */

export function callLibrary<Name extends keyof LibraryApi>(
  page: Page,
  name: Name,
  ...args: Parameters<LibraryApi[Name]>
): ReturnType<LibraryApi[Name]> {
  return page.evaluate(
    async (request) => {
      const { library } = window.therss as unknown as {
        library: Record<string, (...values: unknown[]) => unknown>
      }
      return library[request.name]!(...request.args)
    },
    { name, args: args as unknown[] }
  ) as ReturnType<LibraryApi[Name]>
}

/** The value of a reply that must be ready. */
export const valueOf = <T>({ status, value }: Reply<T>): T => {
  if (status.phase !== 'ready' || value === null)
    throw new Error(`Not ready: ${JSON.stringify(status)}`)
  return value
}

/** What a step can use of the earlier replies of its own side. */
export interface Side {
  /** The number of the newest change that can be undone, and all of them in their order. */
  readonly undo: string
  readonly undos: readonly string[]
  /** The cursor of the newest list that has another page. */
  readonly cursor: string
}
type Request = {
  [Name in keyof LibraryApi]: readonly [Name, ...Parameters<LibraryApi[Name]>]
}[keyof LibraryApi]
export type Step = Request | ((side: Side) => Request) | { readonly outside: () => void }

export const change = (sent: LibraryChange): Step => ['change', sent]

/** What differs between two correct libraries: their numbers, times, tickets and cursors. */
function plain(value: unknown, outside: number): unknown {
  return JSON.parse(
    JSON.stringify(value, (key, part: unknown) => {
      if (key === 'seq') return undefined
      if (key === 'outside') return Number(part) - outside
      // The stand-in shows a list in the order of insertion and not the newest first.
      if (key === 'entries' && Array.isArray(part))
        return [...(part as LibraryEntry[])].sort((one, other) =>
          one.state.key < other.state.key ? -1 : 1
        )
      const isMasked = [
        'changeId',
        'next',
        'ticket',
        'createdAt',
        'updatedAt',
        'obtainedAt'
      ].includes(key)
      return isMasked && part !== null ? `<${key}>` : part
    })
  ) as unknown
}

async function run(
  steps: readonly Step[],
  call: (request: Request) => Promise<Reply<unknown>>
): Promise<readonly unknown[]> {
  const undos: string[] = []
  let cursor = ''
  let seq = -1
  let first: number | null = null
  const replies: unknown[] = []
  for (const step of steps) {
    if ('outside' in step) {
      step.outside()
      continue
    }
    const request =
      typeof step === 'function' ? step({ undo: undos.at(-1) ?? '', undos, cursor }) : step
    let reply: Reply<unknown>
    try {
      reply = await call(request)
    } catch (error) {
      // Electron puts the name of the channel before the text.
      const isInvalid = String(error).includes('Invalid library request')
      replies.push({ request, rejected: isInvalid ? 'Invalid library request' : String(error) })
      continue
    }
    const value = Object(reply.value) as { changeId?: string | null; next?: string | null }
    if (value.changeId) undos.push(value.changeId)
    if (value.next) cursor = value.next
    if (reply.status.phase === 'ready') first ??= reply.status.outside
    // A repeated undo gives the same reply again, with its old number.
    const isOlder = reply.seq <= seq
    seq = Math.max(seq, reply.seq)
    replies.push({
      request: plain(typeof step === 'function' ? request[0] : request, 0),
      isOlder,
      reply: plain(reply, first ?? 0)
    })
  }
  return replies
}

export const runOnPage = (page: Page, steps: readonly Step[]) =>
  run(
    steps,
    ([name, ...args]) => callLibrary(page, name, ...(args as never)) as Promise<Reply<unknown>>
  )

export const runOnFake = (fake: FakeLibrary, steps: readonly Step[]) =>
  run(
    steps,
    async ([name, ...args]) =>
      Reflect.apply(fake.api[name], undefined, args) as Promise<Reply<unknown>>
  )
