// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LeaveMessage } from '../../../../shared/unifiedSettings'
import { fakeUnified } from '../app/unified.testSupport'
import { followLeaving } from './followLeaving'

const NOTHING = { notes: false, settings: false, saving: false }
const [FIRST, SECOND] = ['first', 'second']

let now: typeof NOTHING
let send: (message: LeaveMessage) => void
let stop: () => void
const answerLeave = vi.fn()
const field = () => document.querySelector('input')!
const isFrozen = () => document.body.hasAttribute('inert')

beforeEach(() => {
  vi.useFakeTimers()
  answerLeave.mockClear()
  now = { ...NOTHING }
  document.body.innerHTML =
    '<main class="tr-surface"><h1>Page</h1><input value="a draft"><button>Save</button></main>'
  const { api } = fakeUnified({}, { onLeave: (listener) => ((send = listener), () => undefined) })
  stop = followLeaving({ ...api, answerLeave }, () => ({ ...now }))
})
afterEach(() => {
  stop()
  vi.useRealTimers()
})

describe('the question of the main process', () => {
  it('stops the editing and has its answer at once', () => {
    now.notes = true
    send({ kind: 'ask', requestId: FIRST })
    expect(isFrozen()).toBe(true)
    expect(answerLeave.mock.calls).toEqual([[{ ...NOTHING, notes: true, requestId: FIRST }]])
    now.notes = false
    vi.advanceTimersByTime(5000)
    expect(answerLeave).toHaveBeenCalledOnce()
  })

  it('has one more answer with all three values when the last write ended', () => {
    Object.assign(now, { notes: true, saving: true })
    send({ kind: 'ask', requestId: FIRST })
    vi.advanceTimersByTime(500)
    expect(answerLeave).toHaveBeenCalledOnce()
    // The draft was what the write saved.
    Object.assign(now, NOTHING)
    vi.advanceTimersByTime(50)
    expect(answerLeave.mock.calls).toEqual([
      [{ requestId: FIRST, notes: true, settings: false, saving: true }],
      [{ requestId: FIRST, ...NOTHING }]
    ])
    vi.advanceTimersByTime(5000)
    expect(answerLeave).toHaveBeenCalledTimes(2)
  })

  it('has no late answer after the page went on, and a new question has its own', () => {
    now.saving = true
    send({ kind: 'ask', requestId: FIRST })
    send({ kind: 'resume', requestId: FIRST })
    now.saving = false
    vi.advanceTimersByTime(5000)
    expect(answerLeave).toHaveBeenCalledOnce()
    send({ kind: 'ask', requestId: SECOND })
    expect(answerLeave).toHaveBeenLastCalledWith({ requestId: SECOND, ...NOTHING })
  })
})

describe('the page during the decision', () => {
  const EVENTS = ['keydown', 'beforeinput', 'paste', 'cut', 'drop', 'pointerdown', 'click'] as const
  const fire = (target: EventTarget, name: string) =>
    target.dispatchEvent(new Event(name, { bubbles: true, cancelable: true }))

  it.each(EVENTS)('does nothing with %s, and later it does again', (name) => {
    const seen = vi.fn()
    document.addEventListener(name, seen, true)
    send({ kind: 'ask', requestId: FIRST })
    expect(fire(field(), name)).toBe(false)
    expect(seen).not.toHaveBeenCalled()
    send({ kind: 'resume', requestId: FIRST })
    expect(fire(field(), name)).toBe(true)
    expect(seen).toHaveBeenCalledOnce()
    document.removeEventListener(name, seen, true)
  })

  it('does not see that a field lost the focus, only that the window did', () => {
    const seen = vi.fn()
    document.addEventListener('focusout', seen)
    window.addEventListener('blur', seen)
    field().focus()
    send({ kind: 'ask', requestId: FIRST })
    field().blur()
    expect(seen).not.toHaveBeenCalled()
    fire(window, 'blur')
    expect(seen).toHaveBeenCalledOnce()
    document.removeEventListener('focusout', seen)
    window.removeEventListener('blur', seen)
  })

  it('goes on with the same text, the same selection and the same focus', () => {
    field().focus()
    field().setSelectionRange(2, 4)
    send({ kind: 'ask', requestId: FIRST })
    field().blur()
    send({ kind: 'resume', requestId: FIRST })
    expect(isFrozen()).toBe(false)
    expect(document.activeElement).toBe(field())
    expect(field().value).toBe('a draft')
    expect([field().selectionStart, field().selectionEnd]).toEqual([2, 4])
  })

  it('goes on at the title when the control is gone or disabled', () => {
    const button = document.querySelector('button')!
    button.focus()
    send({ kind: 'ask', requestId: FIRST })
    button.disabled = true
    button.blur()
    send({ kind: 'resume', requestId: FIRST })
    expect(document.activeElement).toBe(document.querySelector('h1'))
  })

  it('moves no focus when nothing had it', () => {
    send({ kind: 'ask', requestId: FIRST })
    send({ kind: 'resume', requestId: FIRST })
    expect(document.activeElement).toBe(document.body)
  })

  it('is free again when nobody follows any more', () => {
    now.saving = true
    send({ kind: 'ask', requestId: FIRST })
    stop()
    expect(isFrozen()).toBe(false)
    now.saving = false
    vi.advanceTimersByTime(5000)
    expect(answerLeave).toHaveBeenCalledOnce()
  })
})
