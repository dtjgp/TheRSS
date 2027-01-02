// @vitest-environment jsdom

import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CANCELED, resultItem, snapshotOf } from './discover.testSupport'
import {
  ask,
  button,
  fake,
  pass,
  question,
  releaseClock,
  resetPage,
  settle,
  show,
  stopClock,
  user
} from './discoverPage.testSupport'

/**
 * A press takes time, and the button can change its action before the release. Such a press does
 * nothing. `e2e/unified-discover-press.spec.ts` proves the same for the clicks of a real window.
 */

const sent = () => fake.search.calls.map(({ args }) => args.request.intent)
const RETRY = '重试未完成的来源'
const PARTLY = snapshotOf('one', 'question A', [resultItem('2612.00001')], {
  arxiv: 'healthy',
  github: 'failed'
})
const DONE = snapshotOf('two', 'question A', [resultItem('2612.00002')])

interface Hold {
  readonly goOn: () => void
  readonly release: () => Promise<void>
}
/** The browser clicks on release only if that very button took the press and still has it. */
async function holdSpace(): Promise<Hold> {
  let pressed: Element | null = null
  const down = (repeat: boolean) => {
    const target = document.activeElement!
    if (fireEvent.keyDown(target, { key: ' ', code: 'Space', repeat })) pressed = target
  }
  down(false)
  return {
    goOn: () => down(true),
    release: async () => {
      const target = document.activeElement!
      fireEvent.keyUp(target, { key: ' ', code: 'Space' })
      if (target === pressed && target instanceof HTMLButtonElement) fireEvent.click(target)
      await settle()
    }
  }
}
const mainButton = () => screen.getByRole('button', { name: /^(检索|取消)$/u })
async function holdMouse(): Promise<Hold> {
  await user.pointer({ keys: '[MouseLeft>]', target: mainButton() })
  return {
    goOn: () => undefined,
    release: async () => {
      await user.pointer({ keys: '[/MouseLeft]', target: mainButton() })
      await settle()
    }
  }
}
const HOLDS = [
  ['the mouse', holdMouse],
  ['the space bar', holdSpace]
] as const
const ENDS = [
  ['finished', () => fake.search.last.reply(DONE)],
  ['failed', () => fake.search.last.fail()],
  ['canceled', () => fake.search.last.fail(CANCELED)]
] as const

/** A search for A runs, B is written already, and the focus is on “cancel”. */
async function writeDuringRun() {
  await show()
  await ask('question A')
  await user.clear(question())
  await user.type(question(), 'question B')
  button('取消').focus()
}

beforeEach(() => {
  resetPage()
  stopClock()
})
afterEach(releaseClock)

describe.each(HOLDS)('a press with %s', (_name, hold) => {
  /** The next press of its own searches, and the one after it cancels. */
  async function worksAgain(before: readonly string[]) {
    expect(sent()).toEqual(before)
    expect(button('检索')).toHaveFocus()
    await (await hold()).release()
    expect(sent()).toEqual([...before, 'question B'])
    expect(button('取消')).toHaveFocus()
    expect(fake.cancel.count).toBe(0)
    await (await hold()).release()
    expect(fake.cancel.count).toBe(1)
  }

  it.each(ENDS)('on “cancel” does nothing when the run %s before the release', async (_n, end) => {
    await writeDuringRun()
    const press = await hold()
    end()
    await settle()
    press.goOn()
    await pass(500)
    press.goOn()
    await press.release()
    await worksAgain(['question A'])
  })

  it.each([
    ['on “cancel”', 'while the button waits', 0, 499],
    ['on the waiting button', 'while it still waits', 100, 200],
    ['on the waiting button', 'after it waited', 100, 900]
  ])('%s and a release %s start nothing', async (_on, _release, from, time) => {
    await writeDuringRun()
    const early = from === 0 ? await hold() : null
    fake.search.last.reply(DONE)
    await settle()
    await pass(from)
    const press = early ?? (await hold())
    press.goOn()
    await pass(time)
    press.goOn()
    await press.release()
    await pass(500)
    await worksAgain(['question A'])
  })

  it('on “cancel” of a retry starts no search', async () => {
    await show(PARTLY)
    await user.clear(question())
    await user.type(question(), 'question B')
    await user.click(button(RETRY))
    const press = await hold()
    fake.retry.last.fail()
    await settle()
    await pass(500)
    press.goOn()
    await press.release()
    expect(fake.retry.count).toBe(1)
    await worksAgain([])
  })
})

describe('a press with the mouse', () => {
  it('does nothing when the pointer leaves the button before the release', async () => {
    await writeDuringRun()
    await holdMouse()
    await user.pointer({ keys: '[/MouseLeft]', target: question() })
    expect(fake.cancel.count).toBe(0)
    fake.search.last.reply(DONE)
    await settle()
    await pass(500)
    await holdMouse()
    await user.pointer({ keys: '[/MouseLeft]', target: question() })
    expect(sent()).toEqual(['question A'])
  })

  it('cancels no run that began after it', async () => {
    await writeDuringRun()
    const press = await holdMouse()
    fake.search.last.fail()
    await settle()
    fireEvent.keyDown(question(), { key: 'Enter' })
    expect(sent()).toEqual(['question A', 'question B'])
    await press.release()
    expect(fake.cancel.count).toBe(0)
  })

  it('does not cancel the search that Enter started before the release', async () => {
    await show()
    const press = await holdMouse()
    fireEvent.keyDown(question(), { key: 'Enter' })
    expect(sent()).toHaveLength(1)
    await press.release()
    expect(fake.cancel.count).toBe(0)
  })
})

it('takes one activation without a press, as assistive technology makes it', async () => {
  await writeDuringRun()
  fireEvent.click(button('取消'))
  expect(fake.cancel.count).toBe(1)
  fake.search.last.fail(CANCELED)
  await settle()
  await pass(500)
  fireEvent.click(button('检索'))
  expect(sent()).toEqual(['question A', 'question B'])
})

it('takes a long press of the space bar as one press', async () => {
  await show()
  button('检索').focus()
  const press = await holdSpace()
  press.goOn()
  press.goOn()
  expect(sent()).toHaveLength(0)
  await press.release()
  expect(sent()).toHaveLength(1)
})

describe('a double click on a link that starts a run', () => {
  const click = (name: string, detail: number) => fireEvent.click(button(name), { detail })

  it('makes one plan when that one fails between the clicks', async () => {
    await show()
    await ask('question A')
    fake.search.last.fail()
    await settle()
    click('重试', 1)
    fake.search.last.fail()
    await settle()
    click('重试', 2)
    click('重试', 3)
    expect(sent()).toHaveLength(2)
    // A click of its own, and a key, do not wait.
    click('重试', 1)
    expect(sent()).toHaveLength(3)
    fake.search.last.fail()
    await settle()
    click('重试', 0)
    expect(sent()).toHaveLength(4)
  })

  it('asks the unfinished sources once', async () => {
    await show(PARTLY)
    click(RETRY, 1)
    fake.retry.last.fail()
    await settle()
    click(RETRY, 2)
    expect(fake.retry.count).toBe(1)
    click(RETRY, 1)
    expect(fake.retry.count).toBe(2)
  })
})
