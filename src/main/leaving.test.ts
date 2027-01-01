import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LeaveAnswer, LeaveMessage } from '../shared/unifiedSettings'
import { ANSWER_LIMIT_MS, FINISH_LIMIT_MS, createLeaving, type LeavingSteps } from './leaving'

interface Window {
  readonly name: string
}
const a: Window = { name: 'a' }
const b: Window = { name: 'b' }
type Unsaved = Omit<LeaveAnswer, 'requestId'>
const NOTHING: Unsaved = { notes: false, settings: false, saving: false }
const END = ['stop reading', 'finish', 'confirmed writes', 'close database', 'quit']

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
const settle = () => vi.advanceTimersByTimeAsync(0)

/** The system question of a test waits for `reply`. The steps are written down in their order. */
function start(replaced: Partial<LeavingSteps<Window>> = {}) {
  const done: string[] = []
  const asked: LeaveMessage[] = []
  const questions: { kind: string; answer: Unsaved; reply: (leaves: boolean) => void }[] = []
  const step = (name: string) => () => void done.push(name)
  const leaving = createLeaving<Window>({
    ask: (window, message) => {
      done.push(`${message.kind} ${window.name}`)
      asked.push(message)
    },
    confirm: (window, kind, { notes, settings, saving }) => {
      done.push(`question ${window.name}`)
      return new Promise((reply) =>
        questions.push({ kind, answer: { notes, settings, saving }, reply })
      )
    },
    close: ({ name }) => void done.push(`close ${name}`),
    stopReading: step('stop reading'),
    finish: async () => step('finish')(),
    confirmedWrites: async () => step('confirmed writes')(),
    closeDatabase: step('close database'),
    quit: step('quit'),
    ...replaced
  })
  /** What the page says to the question `at`, or to the last one. */
  const answer = async (unsaved: Partial<Unsaved>, at = asked.length - 1, window = a) => {
    leaving.answer(window, { requestId: asked[at]!.requestId, ...NOTHING, ...unsaved })
    await settle()
  }
  const reply = async (leaves: boolean) => {
    questions.at(-1)!.reply(leaves)
    await settle()
  }
  return { done, asked, questions, step, leaving, answer, reply }
}

describe('the end of a start that failed', () => {
  const FAILED = ['report', ...END.slice(0, -1), 'exit']

  it('reports first, takes the steps of a quit, and ends with its own last one, once', async () => {
    const { done, step, leaving } = start()
    const wanted = leaving.stillWanted(a)
    const report = () => {
      // The report can wait for the user, and nothing else decides meanwhile.
      expect([leaving.isQuitting(), wanted(), leaving.isFrozen(a)]).toEqual([true, false, true])
      leaving.request(a, 'quit')
      leaving.request(null, 'quit')
      step('report')()
    }
    leaving.fail(report, step('exit'))
    leaving.fail(report, step('exit'))
    await settle()
    leaving.request(a, 'quit')
    await vi.advanceTimersByTimeAsync(FINISH_LIMIT_MS)
    expect(done).toEqual(FAILED)
  })

  it('takes its steps also when the report fails', async () => {
    const { done, step, leaving } = start()
    const report = () => {
      throw new Error('no window')
    }
    expect(() => leaving.fail(report, step('exit'))).toThrow('no window')
    await settle()
    expect(done).toEqual(FAILED.slice(1))
  })

  it.each([true, false])('takes no late answer of the system question: %s', async (leaves) => {
    const { done, step, leaving, answer, reply } = start()
    leaving.request(a, 'quit')
    await answer({ notes: true })
    leaving.fail(step('report'), step('exit'))
    await reply(leaves)
    expect(done).toEqual(['ask a', 'question a', ...FAILED])
  })

  it('takes no late answer of the page, and does not wait for it', async () => {
    const { done, step, leaving, answer } = start()
    leaving.request(a, 'close')
    leaving.fail(step('report'), step('exit'))
    await answer({ notes: true })
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
    expect(done).toEqual(['ask a', ...FAILED])
  })

  it('changes nothing after the quit is decided', async () => {
    const { done, step, leaving } = start()
    leaving.request(null, 'quit')
    leaving.fail(step('report'), step('exit'))
    await settle()
    expect(done).toEqual(END)
  })

  it('has the limits of a quit: one for the tasks, and none for a confirmed write', async () => {
    const never = () => new Promise<void>(() => {})
    const tasks = start({ finish: never })
    tasks.leaving.fail(tasks.step('report'), tasks.step('exit'))
    await vi.advanceTimersByTimeAsync(FINISH_LIMIT_MS - 1)
    expect(tasks.done).toEqual(['report', 'stop reading'])
    await vi.advanceTimersByTimeAsync(1)
    expect(tasks.done).toEqual(FAILED.filter((name) => name !== 'finish'))

    const write = start({ confirmedWrites: never })
    write.leaving.fail(write.step('report'), write.step('exit'))
    await vi.advanceTimersByTimeAsync(10 * FINISH_LIMIT_MS)
    expect(write.done).toEqual(['report', 'stop reading', 'finish'])
  })
})

describe('closing a window without anything unsaved (Q1)', () => {
  it('asks the page once, shows no question and ends only the tasks of this window', async () => {
    const { done, leaving, answer } = start()
    const wanted = [leaving.stillWanted(a), leaving.stillWanted(b)]
    leaving.request(a, 'close')
    leaving.request(a, 'close')
    expect(done).toEqual(['ask a'])
    expect(leaving.isFrozen(a)).toBe(true)
    expect(leaving.isFrozen(b)).toBe(false)
    // Nothing is decided yet, so its tasks go on.
    expect(wanted.map((isWanted) => isWanted())).toEqual([true, true])
    await answer({})
    leaving.request(a, 'close')
    expect(done).toEqual(['ask a', 'close a'])
    expect(wanted.map((isWanted) => isWanted())).toEqual([false, true])
    // A new check of the same window does not bring it back, and a new window has its own.
    expect(leaving.stillWanted(a)()).toBe(false)
    expect(leaving.stillWanted({ name: 'c' })()).toBe(true)
    expect(leaving.isFrozen(a)).toBe(true)
    expect(leaving.isQuitting()).toBe(false)
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
    expect(done).toEqual(['ask a', 'close a'])
  })

  it('leaves a page that never answers after two seconds', async () => {
    const { done, leaving } = start()
    leaving.request(a, 'close')
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1)
    expect(done).toEqual(['ask a'])
    await vi.advanceTimersByTimeAsync(1)
    expect(done).toEqual(['ask a', 'close a'])
  })
})

describe('the question about unsaved content (Q1)', () => {
  it.each<Partial<Unsaved>>([{ notes: true }, { settings: true }, { notes: true, settings: true }])(
    'comes at once for %o',
    async (unsaved) => {
      const { questions, leaving, answer } = start()
      leaving.request(a, 'close')
      await answer(unsaved)
      expect(questions).toMatchObject([{ kind: 'close', answer: { ...NOTHING, ...unsaved } }])
    }
  )

  it('does not come when the save ends within two seconds', async () => {
    const { done, leaving, answer } = start()
    leaving.request(a, 'close')
    await answer({ saving: true })
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1)
    expect(done).toEqual(['ask a'])
    await answer({})
    expect(done).toEqual(['ask a', 'close a'])
  })

  it('comes after two seconds, counted from the first request, when the save did not end', async () => {
    const { questions, leaving, answer } = start()
    leaving.request(a, 'close')
    await vi.advanceTimersByTimeAsync(1_500)
    await answer({ notes: true, settings: true, saving: true })
    await vi.advanceTimersByTimeAsync(499)
    expect(questions).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(questions).toMatchObject([{ answer: { notes: true, settings: true, saving: true } }])
  })

  it('looks at all three values again when the save failed meanwhile', async () => {
    const { questions, leaving, answer } = start()
    leaving.request(a, 'close')
    await answer({ saving: true })
    await answer({ notes: true })
    expect(questions).toMatchObject([{ answer: { ...NOTHING, notes: true } }])
  })

  it('closes after “do not save”, and asks nothing again', async () => {
    const { done, leaving, answer, reply } = start()
    const wanted = leaving.stillWanted(a)
    leaving.request(a, 'close')
    await answer({ notes: true })
    leaving.request(a, 'close')
    expect(wanted()).toBe(true)
    await reply(true)
    leaving.request(a, 'close')
    expect(done).toEqual(['ask a', 'question a', 'close a'])
    expect(wanted()).toBe(false)
  })

  it('gives the page back after “return”, and the next request asks again', async () => {
    const { done, asked, leaving, answer, reply } = start()
    const wanted = leaving.stillWanted(a)
    for (const leaves of [false, true]) {
      leaving.request(a, 'close')
      await answer({ notes: true })
      await reply(leaves)
      expect(leaving.isFrozen(a)).toBe(leaves)
      expect(wanted()).toBe(!leaves)
    }
    expect(done).toEqual(['ask a', 'question a', 'resume a', 'ask a', 'question a', 'close a'])
    expect(asked[1]!.requestId).toBe(asked[0]!.requestId)
    expect(asked[2]!.requestId).not.toBe(asked[0]!.requestId)
  })

  it.each<[string, LeavingSteps<Window>['confirm']]>([
    ['is rejected', async () => Promise.reject(new Error('No dialog'))],
    [
      'throws',
      () => {
        throw new Error('No dialog')
      }
    ]
  ])('gives the page back when the system dialog %s', async (_, confirm) => {
    const { done, leaving, answer } = start({ confirm })
    leaving.request(a, 'close')
    await answer({ notes: true })
    expect(done).toEqual(['ask a', 'resume a'])
    expect(leaving.isFrozen(a)).toBe(false)
  })

  it('takes no answer to an earlier request, of another window, or during the question', async () => {
    const { questions, leaving, answer, reply } = start()
    leaving.request(a, 'close')
    await answer({}, 0, b)
    await answer({ notes: true })
    // The page may not take the question back.
    await answer({})
    expect(questions).toHaveLength(1)
    await reply(false)
    leaving.request(a, 'close')
    await answer({}, 0)
    expect(questions).toHaveLength(1)
    expect(leaving.isFrozen(a)).toBe(true)
    await answer({ settings: true })
    expect(questions).toHaveLength(2)
  })

  it('takes no late answer for a window that was opened again', async () => {
    const { done, asked, leaving, answer } = start()
    leaving.request(a, 'close')
    await answer({})
    leaving.request(b, 'close')
    leaving.answer(b, { requestId: asked[0]!.requestId, ...NOTHING })
    expect(done).toEqual(['ask a', 'close a', 'ask b'])
    await answer({}, 1, b)
    expect(done).toEqual(['ask a', 'close a', 'ask b', 'close b'])
  })
})

describe('quitting', () => {
  it('without a window asks nobody and does not wait', async () => {
    const { done, leaving } = start()
    leaving.request(null, 'quit')
    await settle()
    expect(done).toEqual(END)
  })

  it('has one question with a window, and returns from it', async () => {
    const { done, questions, leaving, answer, reply } = start()
    leaving.request(a, 'quit')
    expect(leaving.isQuitting()).toBe(false)
    await answer({ settings: true })
    leaving.request(a, 'quit')
    leaving.request(a, 'close')
    expect(questions).toMatchObject([{ kind: 'quit' }])
    await reply(false)
    expect(done).toEqual(['ask a', 'question a', 'resume a'])
    leaving.request(a, 'quit')
    await answer({ settings: true })
    await reply(true)
    expect(done.slice(3)).toEqual(['ask a', 'question a', ...END])
  })

  it.each(['asked', 'in question'])(
    'replaces the closing of a window that is %s',
    async (phase) => {
      const { done, questions, leaving, answer, reply } = start()
      leaving.request(a, 'close')
      if (phase === 'in question') await answer({ notes: true })
      leaving.request(a, 'quit')
      if (phase === 'asked') await answer({ notes: true })
      expect(questions).toHaveLength(1)
      await reply(true)
      expect(done).toEqual(['ask a', 'question a', ...END])
      expect(leaving.stillWanted(b)()).toBe(false)
    }
  )

  it('stays off when the user returned from the question for both', async () => {
    const { done, leaving, answer, reply } = start()
    leaving.request(a, 'close')
    await answer({ notes: true })
    leaving.request(a, 'quit')
    await reply(false)
    await vi.advanceTimersByTimeAsync(FINISH_LIMIT_MS)
    expect(done).toEqual(['ask a', 'question a', 'resume a'])
    // The old wish to quit is gone, too.
    leaving.request(a, 'close')
    await answer({})
    expect(done.at(-1)).toBe('close a')
  })

  it('happens once, also after a window was left', async () => {
    const { done, leaving, answer } = start()
    leaving.request(a, 'close')
    await answer({})
    leaving.request(a, 'quit')
    leaving.request(null, 'quit')
    leaving.request(b, 'close')
    await settle()
    leaving.request(null, 'quit')
    await settle()
    expect(done).toEqual(['ask a', 'close a', ...END])
  })

  it('ends all tasks first and closes the database after the confirmed writes (Q3, Q4)', async () => {
    let endWrite!: () => void
    const write = new Promise<void>((resolve) => (endWrite = resolve))
    const { done, leaving } = start({ confirmedWrites: () => write })
    const wanted = leaving.stillWanted(a)
    leaving.request(null, 'quit')
    expect(wanted()).toBe(false)
    expect(leaving.isFrozen(a)).toBe(true)
    // A confirmed write has no limit.
    await vi.advanceTimersByTimeAsync(10 * FINISH_LIMIT_MS)
    expect(done).toEqual(['stop reading', 'finish'])
    endWrite()
    await settle()
    expect(done).toEqual(['stop reading', 'finish', 'close database', 'quit'])
  })

  it('waits 20 seconds for a task that never ends, and hears no late failure (Q3)', async () => {
    let fail!: (error: Error) => void
    const never = new Promise<void>((_, reject) => (fail = reject))
    const { done, leaving } = start({ finish: () => never })
    leaving.request(null, 'quit')
    await vi.advanceTimersByTimeAsync(19_999)
    expect(done).toEqual(['stop reading'])
    await vi.advanceTimersByTimeAsync(1)
    expect(done).toEqual(['stop reading', 'confirmed writes', 'close database', 'quit'])
    fail(new Error('Late'))
    await settle()
    expect(done.filter((name) => name === 'quit')).toHaveLength(1)
  })

  it('goes on when a step fails', async () => {
    const fail = () => {
      throw new Error('Failed')
    }
    const { done, step, leaving } = start({
      stopReading: fail,
      finish: async () => fail(),
      confirmedWrites: async () => {
        step('confirmed writes')()
        fail()
      }
    })
    leaving.request(null, 'quit')
    await settle()
    expect(done).toEqual(['confirmed writes', 'close database', 'quit'])
  })
})
