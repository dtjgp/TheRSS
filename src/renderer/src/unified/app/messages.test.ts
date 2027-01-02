import { expect, it, vi } from 'vitest'
import { textOf, type LiveText } from '../copy/language'
import { createMessenger } from './messages'

const setup = () => {
  const show = vi.fn()
  const messenger = createMessenger(show)
  const texts = () => show.mock.calls.map(([{ text }]) => textOf(text as LiveText))
  return { ...messenger, texts }
}

it('R2-06: an answer does not cover the message of a newer action', () => {
  const { beginAction, canTell, notify, texts } = setup()
  const [first, second] = [beginAction(), beginAction()]
  // Nothing newer was told yet, so the first one can still tell its end.
  expect(canTell(first)).toBe(true)
  expect(notify({ text: () => 'second' }, second)).toBe(true)
  expect(canTell(first)).toBe(false)
  expect(notify({ text: () => 'first' }, first)).toBe(false)
  expect(texts()).toEqual(['second'])
})

it('an action can tell twice, and one that began later can tell after it', () => {
  const { beginAction, notify, texts } = setup()
  const [first, second] = [beginAction(), beginAction()]
  notify({ text: () => 'a' }, first)
  notify({ text: () => 'b' }, first)
  notify({ text: () => 'c' }, second)
  expect(texts()).toEqual(['a', 'b', 'c'])
})

it('a message without an action is the newest one', () => {
  const { beginAction, notify, texts } = setup()
  const first = beginAction()
  notify({ text: () => 'now' })
  expect(notify({ text: () => 'late' }, first)).toBe(false)
  expect(texts()).toEqual(['now'])
})

it('the answer to a press that sends nothing does not silence the action before it', () => {
  const { beginAction, notify, texts } = setup()
  const first = beginAction()
  expect(notify({ text: () => 'refused' }, 'aside')).toBe(true)
  expect(notify({ text: () => 'first' }, first)).toBe(true)
  expect(texts()).toEqual(['refused', 'first'])
})
