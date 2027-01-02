// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkKey } from '../../../../shared/library'
import { createShell, surfaceOf, type Shell } from './navigator'
import type { ReaderSourceSnapshot } from './readerSource'
import { createUndoSlot } from './undo'

const TICKET = { scope: 'src_one', epoch: 1 }
const RECORD = { kind: 'saved', itemId: 'arxiv:1' } as const

function setup() {
  const calls: string[] = []
  const log =
    (name: string) =>
    (...args: readonly unknown[]) =>
      void calls.push([name, ...args.filter((arg) => arg !== undefined)].join(' '))
  let ticket: ReaderSourceSnapshot['ticket'] = TICKET
  const undo = createUndoSlot()
  const shell = createShell({
    source: {
      subscribe: () => () => undefined,
      getSnapshot: () => ({ config: null, ticket }),
      isCurrent: (given) => given === ticket
    },
    undo,
    pages: () => ({
      today: {
        closePaper: log('today.close'),
        openEdition: log('today.open'),
        cancelOpenEdition: log('today.cancel')
      },
      weekly: { closePaper: log('weekly.close') },
      discover: { open: log('discover.open') }
    })
  })
  for (const surface of ['today', 'weekly', 'discover', 'project', 'record'] as const)
    shell.onHide(surface, () =>
      calls.push(`hide ${surface} from ${surfaceOf(shell.getSnapshot())}`)
    )
  shell.onLeave('discover', log('discover.leave'))
  const take = () => calls.splice(0)
  return { shell, undo, take, changeSource: () => (ticket = { ...TICKET, epoch: 2 }) }
}
let f: ReturnType<typeof setup>
let shell: Shell
const at = () => {
  const { page, returnTo } = shell.getSnapshot()
  return [page, surfaceOf(shell.getSnapshot()), returnTo?.kind ?? null]
}
beforeEach(() => {
  f = setup()
  shell = f.shell
  document.body.innerHTML = '<button id="one">1</button><button id="two">2</button>'
})
const focus = (id: string) => {
  const element = document.getElementById(id)!
  element.focus()
  return element
}

describe('pages', () => {
  it('closes the reader of the old page and ends focus reading, but not on the same page', () => {
    shell.setFocusMode(true)
    shell.openPage('today')
    expect(f.take()).toEqual([])
    expect(shell.getSnapshot().focusMode).toBe(true)
    shell.openPage('discover')
    // The page is still shown when its scroll positions are read.
    expect(f.take()).toEqual(['today.close', 'hide today from today'])
    expect(shell.getSnapshot().focusMode).toBe(false)
    shell.openPage('library')
    expect(f.take()).toEqual(['discover.leave', 'hide discover from discover'])
  })

  it('has one page for the projects, which remembers the last one', () => {
    shell.openProject('one')
    expect(f.take()).toEqual(['today.close', 'hide today from today'])
    expect(shell.getSnapshot()).toMatchObject({ page: 'project', projectId: 'one' })
    shell.openProject('one')
    expect(f.take()).toEqual([])
    shell.openProject('two')
    expect(f.take()).toEqual(['hide project from project'])
    shell.openPage('library')
    expect(shell.getSnapshot()).toMatchObject({ page: 'library', projectId: 'two' })
  })

  it('opens a work in front of the page, with what its reader shows first', () => {
    const key = 'arxiv:2612.24109' as WorkKey
    shell.openWork(key)
    expect(shell.getSnapshot().record?.target).toEqual({ kind: 'work', key })
    shell.openWork(key, { tab: 'notes', noteId: 'note' })
    expect(shell.getSnapshot().record?.target).toEqual({
      kind: 'work',
      key,
      tab: 'notes',
      noteId: 'note'
    })
    expect(at()).toEqual(['today', 'record', 'record'])
    shell.goBack()
    expect(at()).toEqual(['today', 'today', null])
  })

  it('opens the discover page before it gives it the question', () => {
    shell.openDiscover('KV cache', true)
    expect(f.take()).toEqual([
      'today.close',
      'hide today from today',
      'discover.open KV cache true'
    ])
    shell.openDiscover('Pruning', false)
    expect(f.take()).toEqual(['discover.open Pruning false'])
  })
})

describe('the source of a weekly paper', () => {
  beforeEach(() => {
    shell.openPage('weekly')
    f.take()
  })
  const jump = () => {
    const button = focus('one')
    shell.openSourceDaily('2026-12-17', '2612.24109')
    return button
  }

  it('opens the daily and returns to the weekly, whose paper stayed open', () => {
    const button = jump()
    expect(f.take()).toEqual(['hide weekly from weekly', 'today.open 2026-12-17 2612.24109'])
    expect(at()).toEqual(['today', 'today', 'weekly'])
    shell.goBack()
    // The unfinished read is given up before anything else.
    expect(f.take()).toEqual(['today.cancel', 'today.close', 'hide today from today'])
    expect(at()).toEqual(['weekly', 'weekly', null])
    expect(shell.getSnapshot().focusReturn?.focus).toBe(button)
    shell.goBack()
    expect(f.take()).toEqual([])
  })

  it('does not return to a control of another source', () => {
    jump()
    f.changeSource()
    shell.goBack()
    expect(at()).toEqual(['weekly', 'weekly', null])
    expect(shell.getSnapshot().focusReturn?.focus).toBeNull()
  })

  it.each([
    ['another page', () => shell.openPage('library'), ['library', 'library', null]],
    ['the weekly itself', () => shell.openPage('weekly'), ['weekly', 'weekly', null]],
    ['another date', () => shell.forgetReturn(), ['today', 'today', null]],
    ['a record', () => shell.openRecord(RECORD), ['today', 'record', 'record']]
  ] as const)('gives up the way back for %s, and closes the paper that waited', (_, act, end) => {
    jump()
    f.take()
    act()
    expect(f.take()).toContain('weekly.close')
    expect(at()).toEqual(end)
  })

  it('keeps the way back while the user stays on the daily page', () => {
    jump()
    shell.openPage('today')
    expect(at()).toEqual(['today', 'today', 'weekly'])
  })

  it('is an ordinary jump from any other page', () => {
    shell.openPage('discover')
    f.take()
    shell.openSourceDaily('2026-12-17', '2612.24109')
    expect(at()).toEqual(['today', 'today', null])
    expect(f.take()).toContain('today.open 2026-12-17 2612.24109')
  })
})

describe('the record page', () => {
  it('lies in front of its page, which keeps its paper', () => {
    const button = focus('one')
    shell.openRecord(RECORD)
    expect(f.take()).toEqual(['hide today from today'])
    expect(at()).toEqual(['today', 'record', 'record'])
    const first = shell.getSnapshot().record
    focus('two')
    shell.openRecord({ kind: 'analysis', analysisId: 'a' })
    expect(shell.getSnapshot().record?.id).not.toBe(first?.id)
    shell.goBack()
    expect(f.take()).toEqual([])
    expect(at()).toEqual(['today', 'today', null])
    expect(shell.getSnapshot().focusReturn?.focus).toBe(button)
  })

  it('R2-09: keeps the key of the work beside the target, and never from the record before', () => {
    const key = 'arxiv:2612.24109' as WorkKey
    shell.openRecord(RECORD, key)
    expect(shell.getSnapshot().record).toMatchObject({ target: RECORD, workKey: key })
    expect(shell.getSnapshot().record!.target).toBe(RECORD)
    shell.openRecord({ kind: 'analysis', analysisId: 'a' })
    expect(shell.getSnapshot().record).not.toHaveProperty('workKey')
    shell.openWork(key)
    expect(shell.getSnapshot().record).not.toHaveProperty('workKey')
  })

  it('goes away with the page behind it when the user chooses a page', () => {
    shell.openRecord(RECORD)
    f.take()
    shell.openPage('today')
    expect(f.take()).toEqual(['today.close', 'hide record from record'])
    expect(at()).toEqual(['today', 'today', null])
  })
})

describe('the search on the way back from a record', () => {
  /** The search on the screen, and what it was when a record was opened. */
  let search = 'first'
  let unregister: () => void
  beforeEach(() => {
    search = 'first'
    unregister = shell.onOpenRecord(() => {
      const kept = search
      return () => {
        // The focus comes back after this, and the field shows its list then.
        expect(at()).toEqual(['today', 'record', 'record'])
        search = kept
      }
    })
  })

  it('is the one that led out of the page, not one of the record page', () => {
    shell.openRecord(RECORD)
    for (const text of ['second', 'third']) {
      search = text
      shell.openRecord({ kind: 'analysis', analysisId: text })
    }
    shell.goBack()
    expect(search).toBe('first')
    // It is used once, and the next record keeps a new one.
    search = 'fourth'
    shell.goBack()
    expect(search).toBe('fourth')
    shell.openRecord(RECORD)
    search = 'fifth'
    shell.goBack()
    expect(search).toBe('fourth')
  })

  it.each([
    ['another page', () => shell.openPage('library')],
    ['the page behind the record', () => shell.openPage('today')],
    ['the source of a report', () => shell.openSourceDaily('2026-12-17', '1')],
    ['another source', () => f.changeSource()]
  ])('is given up for %s', (_name, act) => {
    shell.openRecord(RECORD)
    search = 'second'
    act()
    shell.goBack()
    expect(search).toBe('second')
  })

  it('needs no search field', () => {
    unregister()
    shell.openRecord(RECORD)
    search = 'second'
    shell.goBack()
    expect(at()).toEqual(['today', 'today', null])
    expect(search).toBe('second')
  })
})

describe('dialogs', () => {
  it('cannot be left while it may not close', () => {
    let canClose = false
    const onClose = vi.fn()
    shell.openRecord(RECORD)
    f.take()
    const opener = focus('two')
    expect(shell.modal.getSnapshot()).toEqual({ open: false, locked: false })
    shell.openDialog({
      label: () => 'Locked',
      render: () => null,
      canClose: () => canClose,
      onClose
    })
    const locked = shell.modal.getSnapshot()
    expect(locked).toEqual({ open: true, locked: true })
    expect(shell.modal.getSnapshot()).toBe(locked)
    shell.openPage('library')
    shell.openRecord(RECORD)
    shell.openSourceDaily('2026-12-17', '1')
    shell.openDiscover('Question', true)
    shell.goBack()
    shell.openDialog({ label: () => 'Another', render: () => null })
    expect(shell.closeDialog()).toBe(false)
    expect(f.take()).toEqual([])
    expect(shell.getSnapshot().dialog?.label()).toBe('Locked')
    canClose = true
    expect(shell.modal.getSnapshot()).toEqual({ open: true, locked: false })
    expect(shell.closeDialog()).toBe(true)
    expect(shell.closeDialog()).toBe(true)
    expect(onClose).toHaveBeenCalledOnce()
    expect(shell.getSnapshot().focusReturn?.focus).toBe(opener)
  })

  it('closes before a command opens another page', () => {
    const onClose = vi.fn()
    shell.openDialog({ label: () => 'One', render: () => null, onClose })
    shell.openPage('library')
    expect(shell.getSnapshot().dialog).toBeNull()
    expect(onClose).toHaveBeenCalledOnce()
    expect(at()).toEqual(['library', 'library', null])
  })
})

describe('messages and tabs', () => {
  it('shows the newest message with the action that belongs to it', () => {
    const action = {
      owner: 'item',
      isValid: () => true,
      run: () => Promise.resolve('done' as const)
    }
    const [saved, copied] = [() => 'Saved', () => 'Copied']
    f.undo.set(action)
    shell.notify({ text: saved, action: 'undo' })
    expect(shell.getSnapshot().message).toMatchObject({ text: saved, undo: action })
    shell.notify({ text: copied })
    expect(shell.getSnapshot().message).toMatchObject({ text: copied, undo: null })
    shell.closeMessage()
    expect(shell.getSnapshot().message).toBeNull()
  })

  it('forgets a requested tab when the page changes', () => {
    shell.requestTab('analysis')
    expect(shell.getSnapshot().tabRequest).toBe('analysis')
    shell.openPage('weekly')
    expect(shell.getSnapshot().tabRequest).toBeNull()
  })
})

describe('the settings', () => {
  const tab = () => shell.getSnapshot().settingsTab

  it('open at the tab that is asked for, or at the last one', () => {
    shell.openSettings()
    expect([at()[0], tab()]).toEqual(['settings', 'sources'])
    shell.openSettings('reading')
    shell.openPage('library')
    shell.openSettings()
    expect([at()[0], tab()]).toEqual(['settings', 'reading'])
  })

  it('do not open behind a dialog that must stay', () => {
    shell.openDialog({ label: () => 'Writing', render: () => null, canClose: () => false })
    shell.openSettings('analysis')
    expect([at()[0], tab()]).toEqual(['today', 'sources'])
  })
})
