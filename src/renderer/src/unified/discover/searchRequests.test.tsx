// @vitest-environment jsdom

import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { refuse } from '../today/fakeReader.testSupport'
import { CANCELED, preferenceOf, resultItem, snapshotOf, summaryOf } from './discover.testSupport'
import {
  ask,
  button,
  fake,
  FIRST,
  pass,
  question,
  releaseClock,
  resetPage,
  rows,
  services,
  settle,
  show,
  stopClock,
  text,
  user
} from './discoverPage.testSupport'

/** Every search can cost money and sends the question away, so each test counts what was sent. */
const sent = () => fake.search.calls.map(({ args }) => args.request)
const EMPTY = snapshotOf('empty', 'empty question')

/** One key press that lasts: the browser clicks a button for every event that nobody stopped. */
function holdEnter(repeats: number): void {
  for (let index = 0; index <= repeats; index += 1) {
    const target = document.activeElement!
    const goesOn = fireEvent.keyDown(target, { key: 'Enter', repeat: index > 0 })
    if (goesOn && target instanceof HTMLButtonElement && !target.disabled) fireEvent.click(target)
  }
}

beforeEach(resetPage)
afterEach(releaseClock)

describe('after a failed plan', () => {
  const failure = () => text(/没有生成检索计划/u)
  const again = () => screen.queryByRole('button', { name: '重试' })
  async function failFor(value: string) {
    await ask(value)
    fake.search.last.fail()
    await settle()
  }

  it('sends exactly the failed request again', async () => {
    await show()
    await failFor('question A')
    await user.click(again()!)
    const request = { intent: 'question A', runner: 'claude', sources: ['arxiv', 'github'] }
    expect(sent()).toEqual([request, request])
    expect(button('取消')).toHaveFocus()
  })

  it('never offers text that was written during the run', async () => {
    await show()
    await ask('question A')
    await user.clear(question())
    await user.type(question(), 'question B')
    fake.search.last.fail()
    await settle()
    expect(failure()).toBeVisible()
    expect(again()).toBeNull()
    act(() => services.discover.searchAgain())
    expect(sent()).toHaveLength(1)
    expect(question().value).toBe('question B')
    await user.type(question(), '{Enter}')
    expect(sent()[1]).toEqual({
      intent: 'question B',
      runner: 'claude',
      sources: ['arxiv', 'github']
    })
  })

  it.each([
    ['the question', () => services.discover.setQuestion('question A and more')],
    ['the sources', () => services.discover.toggleSource('github')],
    ['the runner', () => services.runners.choose('model-provider')]
  ])('takes the offer back when %s changed', async (_name, change) => {
    await show()
    await failFor('question A')
    expect(again()).toBeVisible()
    act(change)
    expect(failure()).toBeVisible()
    expect(again()).toBeNull()
    act(() => services.discover.searchAgain())
    expect(sent()).toHaveLength(1)
  })

  it('takes the offer back for good when a recent search was chosen', async () => {
    fake.recent.auto = () => [summaryOf(EMPTY)]
    await show()
    await failFor('question A')
    await user.click(button('empty question'))
    expect(again()).toBeNull()
    expect(failure()).toBeVisible()
    act(() => services.discover.setQuestion('question A'))
    expect(again()).toBeNull()
    act(() => services.discover.searchAgain())
    expect(sent()).toHaveLength(1)
  })
})

describe('one action, one search', () => {
  const NEXT = snapshotOf('two', 'question A', [resultItem('2612.00002')])

  it('takes one long Enter on the button as one search and never cancels it', async () => {
    stopClock()
    await show()
    button('检索').focus()
    holdEnter(3)
    expect(sent()).toHaveLength(1)
    expect(fake.cancel.count).toBe(0)
    // The run ends while the key is still down.
    fake.search.last.reply(NEXT)
    await settle()
    await pass(700)
    expect(fireEvent.keyDown(button('检索'), { key: 'Enter', repeat: true })).toBe(false)
    // Two presses are two actions: a search, and its end.
    holdEnter(0)
    expect(sent()).toHaveLength(2)
    holdEnter(0)
    expect(fake.cancel.count).toBe(1)
  })

  it('does not cancel a retry with the Enter that started it', async () => {
    await show(
      snapshotOf('one', 'question A', [resultItem('2612.00001')], {
        arxiv: 'healthy',
        github: 'failed'
      })
    )
    button('重试未完成的来源').focus()
    holdEnter(3)
    expect(button('取消')).toHaveFocus()
    expect([fake.retry.count, fake.cancel.count]).toEqual([1, 0])

    fake.retry.last.fail()
    await settle()
    await ask('question B')
    fake.search.last.fail()
    await settle()
    button('重试').focus()
    holdEnter(3)
    expect(button('取消')).toHaveFocus()
    expect([sent().length, fake.cancel.count]).toEqual([2, 0])
  })
})

describe('“cancel” that becomes “search” under the finger', () => {
  const endOf = (outcomes: Parameters<typeof snapshotOf>[3]) =>
    snapshotOf('two', 'question A', [resultItem('2612.00002')], outcomes)
  const PARTLY = endOf({ arxiv: 'healthy', github: 'failed' })
  const PRESSES = [
    ['Enter', () => user.keyboard('{Enter}')],
    ['the space bar', () => user.keyboard(' ')],
    ['a click', () => user.click(button('检索'))]
  ] as const
  const ENDS = [
    ['finished', () => fake.search.last.reply(endOf({ arxiv: 'healthy', github: 'healthy' }))],
    ['partly finished', () => fake.search.last.reply(PARTLY)],
    ['failed', () => fake.search.last.fail()],
    ['canceled', () => fake.search.last.fail(CANCELED)]
  ] as const
  const SAME = { intent: 'question A', runner: 'claude', sources: ['arxiv', 'github'] }
  const INPUTS = [
    ['the same input', () => undefined, SAME],
    [
      'another question',
      () => services.discover.setQuestion('question B'),
      { ...SAME, intent: 'question B' }
    ],
    [
      'other sources',
      () => services.discover.toggleSource('github'),
      { ...SAME, sources: ['arxiv'] }
    ],
    [
      'another runner',
      () => services.runners.choose('model-provider'),
      { ...SAME, runner: 'model-provider' }
    ]
  ] as const
  const CASES = ENDS.flatMap(([end, finish]) =>
    INPUTS.flatMap(([input, change, request]) =>
      PRESSES.map(([name, press]) => ({ end, finish, input, change, request, name, press }))
    )
  )

  /** Nothing is sent for half a second, the focus stays, and nothing is made up for later. */
  async function ignoresPresses(press: () => Promise<void>) {
    const before = sent().length
    const isUnavailable = () => button('检索').getAttribute('aria-disabled') === 'true'
    expect(button('检索')).toHaveFocus()
    expect(isUnavailable()).toBe(true)
    await press()
    await pass(499)
    await press()
    expect(isUnavailable()).toBe(true)
    await pass(1)
    expect(isUnavailable()).toBe(false)
    expect(button('检索')).toHaveFocus()
    expect(sent()).toHaveLength(before)
    await press()
    expect(sent()).toHaveLength(before + 1)
  }

  beforeEach(stopClock)

  it.each(CASES)(
    'starts nothing with $input when the run $end and $name comes late',
    async ({ finish, change, request, press }) => {
      await show()
      await ask('question A')
      button('取消').focus()
      finish()
      await settle()
      act(change)
      await ignoresPresses(press)
      expect(sent()).toEqual([SAME, request])
    }
  )

  it.each(
    PRESSES.flatMap(([name, press]) => [
      { name, press, text: 'question A' },
      { name, press, text: 'question B' }
    ])
  )(
    'starts nothing for “$text” when a retry ends and $name comes late',
    async ({ press, text: written }) => {
      await show(PARTLY)
      act(() => services.discover.setQuestion(written))
      await user.click(button('重试未完成的来源'))
      expect(button('取消')).toHaveFocus()
      fake.retry.last.fail()
      await settle()
      await ignoresPresses(press)
      expect(sent()).toEqual([{ ...SAME, intent: written }])
    }
  )

  it.each(ENDS)('takes Enter in the question at once after a run that %s', async (_name, end) => {
    await show()
    await ask('question A')
    await user.type(question(), ' new')
    end()
    await settle()
    await user.type(question(), '{Enter}')
    expect(sent()).toEqual([SAME, { ...SAME, intent: 'question A new' }])
    // The new run can be canceled at once.
    expect(button('取消')).not.toHaveAttribute('aria-disabled')
    await user.click(button('取消'))
    expect(fake.cancel.count).toBe(1)
  })
})

describe('Enter while a search cannot start', () => {
  const enter = () => user.type(question(), '{Enter}')

  it('changes no runner and sends nothing later', async () => {
    fake.agents.auto = () => []
    await show()
    const current = () => services.runners.getSnapshot().current
    await enter()
    await settle()
    expect([current(), sent().length]).toEqual(['claude', 0])
    await user.click(button('计划：本机 Claude Code'))
    await user.click(
      within(screen.getByRole('menu')).getByRole('menuitemradio', { name: /模型服务/u })
    )
    await settle()
    expect([current(), sent().length]).toEqual(['model-provider', 0])
    await enter()
    expect(sent()).toEqual([
      { intent: 'first question', runner: 'model-provider', sources: ['arxiv', 'github'] }
    ])
  })

  it.each([
    [
      'the sources',
      () => (fake.preference.auto = refuse),
      () => (fake.preference.auto = () => preferenceOf(['arxiv', 'github']))
    ],
    ['the runners', () => (fake.provider.auto = refuse), () => (fake.provider.auto = () => null)]
  ])('sends nothing when %s can be read again', async (_name, fail, repair) => {
    fail()
    await show()
    await enter()
    repair()
    await user.click(button('重试'))
    await settle()
    expect(button('检索')).toBeEnabled()
    expect(sent()).toEqual([])
    expect(rows()).toEqual(FIRST.items.map(({ id }) => id))
    await enter()
    expect(sent()).toHaveLength(1)
  })
})
