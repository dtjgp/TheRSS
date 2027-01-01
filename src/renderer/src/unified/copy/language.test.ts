import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  currentLanguage,
  live,
  onLanguageChange,
  plural,
  setLanguage,
  textOf,
  type Words
} from './language'

const zh = {
  title: '标题',
  empty: null as string | null,
  list: ['一', '二'],
  count: (total: number) => `${total} 篇`,
  notes: {
    save: '保存',
    full: (name: string, total: number) => `${name}已有 ${total} 条`,
    empty: { heading: '没有摘记' }
  }
}
const en = {
  title: 'Title',
  empty: null,
  list: ['One', 'Two'],
  count: (total: number) => plural(total, '1 paper', `${total} papers`),
  notes: {
    save: 'Save',
    full: (name: string, total: number) => `${name} has ${total}`,
    empty: { heading: 'No notes' }
  }
} satisfies Words<typeof zh>

afterEach(() => setLanguage('zh'))

describe('live texts', () => {
  it('follow the language, also in parts that were taken out before', () => {
    const copy = live(zh, en)
    const { notes, count } = copy
    const { full, empty } = notes
    const read = () => [
      ...[copy.title, copy.empty, ...copy.list, count(2)],
      ...[notes.save, full('A', 3), empty.heading]
    ]
    const chinese = ['标题', null, '一', '二', '2 篇', '保存', 'A已有 3 条', '没有摘记']
    expect(read()).toEqual(chinese)
    setLanguage('en')
    expect(read()).toEqual(['Title', null, 'One', 'Two', '2 papers', 'Save', 'A has 3', 'No notes'])
    setLanguage('zh')
    expect(read()).toEqual(chinese)
  })

  it('keep the identity of every object and function', () => {
    const copy = live(zh, en)
    const parts = () => [copy.notes, copy.notes.empty, copy.count, copy.notes.full]
    const before = parts()
    setLanguage('en')
    parts().forEach((part, index) => expect(part).toBe(before[index]))
  })

  it('can be listed and spread, and nobody can change them', () => {
    const copy = live(zh, en)
    setLanguage('en')
    expect(Object.keys(copy)).toEqual(Object.keys(zh))
    expect({ ...copy.notes }.save).toBe('Save')
    expect(() => Object.assign(copy.notes, { save: 'x' })).toThrow(TypeError)
  })

  it('can be one function', () => {
    const count = live(zh.count, en.count)
    setLanguage('en')
    expect([0, 1, 2].map(count)).toEqual(['0 papers', '1 paper', '2 papers'])
  })
})

describe('the language', () => {
  it('is Chinese at first, and tells the listeners only of a change', () => {
    const listener = vi.fn(() => currentLanguage())
    const stop = onLanguageChange(listener)
    expect(currentLanguage()).toBe('zh')
    setLanguage('zh')
    expect(listener).not.toHaveBeenCalled()
    setLanguage('en')
    expect(listener).toHaveReturnedWith('en')
    stop()
    setLanguage('zh')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('is read when a text is shown, not when it is made', () => {
    const copy = live(zh, en)
    const text = () => copy.title
    setLanguage('en')
    expect(textOf(text)).toBe('Title')
    // @ts-expect-error A plain text would keep the words of the time when it was made.
    expect(() => textOf('fixed')).toThrow()
  })
})

it('counts one apart from every other number', () => {
  expect([0, 1, 2, 11].map((count) => plural(count, 'one', 'other'))).toEqual([
    ...['other', 'one', 'other', 'other']
  ])
})

/** `npm run typecheck` reports each line below that compiles although it must not. */
it('does not compile with a missing, an extra or another text', () => {
  const words = {
    // @ts-expect-error A text is missing.
    missing: { heading: 'No notes' } satisfies Words<{ heading: '无'; text: '无' }>,
    // @ts-expect-error A text is unknown.
    extra: { heading: 'No notes', text: '' } satisfies Words<{ heading: '无' }>,
    nested: {
      // @ts-expect-error A text is unknown inside.
      empty: { heading: '', other: '' }
    } satisfies Words<{ empty: { heading: '无' } }>,
    // @ts-expect-error The parameter has another type.
    parameter: ((total: string) => total) satisfies Words<(total: number) => '无'>,
    // @ts-expect-error A text is not a function.
    kind: { heading: () => 'x' } satisfies Words<{ heading: '无' }>,
    // @ts-expect-error The list is shorter.
    list: ['a'] satisfies Words<readonly ['一', '二']>
  }
  expect(Object.keys(words)).toHaveLength(6)
})
