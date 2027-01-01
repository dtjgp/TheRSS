import type { UiLanguage } from '../../../../shared/unifiedSettings'

/** The language of the interface. Contract: M5_CONTRACT.md, section 2. */

/** The same structure and the same parameters, with any words. */
export type Words<T> = T extends string
  ? string
  : T extends (...args: infer Args) => infer Result
    ? (...args: Args) => Words<Result>
    : T extends object
      ? { readonly [Key in keyof T]: Words<T[Key]> }
      : T

let current: UiLanguage = 'zh'
const listeners = new Set<() => void>()

export const currentLanguage = (): UiLanguage => current

/** Also names the language of the document, so that the two can never differ. */
export function setLanguage(language: UiLanguage): void {
  if (typeof document !== 'undefined')
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN'
  if (language === current) return
  current = language
  for (const listener of [...listeners]) listener()
}

export function onLanguageChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

type Parts = Readonly<Record<string, unknown>>
type AnyFunction = (...args: unknown[]) => unknown
const isBranch = (value: unknown): value is Parts =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The texts of both languages as one object. A text and a list are chosen when they are read, a
 * function chooses when it is called, and every object inside keeps its identity. So a part can be
 * taken out once, but a text cannot: it would stay in the language of that moment.
 */
export function live<T extends object>(zh: T, en: Words<T>): Words<T> {
  const joined = (one: unknown, other: unknown): unknown => {
    if (typeof one === 'function')
      return (...args: unknown[]) => ((current === 'en' ? other : one) as AnyFunction)(...args)
    const result = {}
    for (const [name, part] of Object.entries(one as Parts)) {
      const twin = (other as Parts)[name]
      const isFixed = typeof part === 'function' || (isBranch(part) && isBranch(twin))
      const descriptor = isFixed
        ? { value: joined(part, twin) }
        : { get: () => (current === 'en' ? twin : part) }
      Object.defineProperty(result, name, { ...descriptor, enumerable: true })
    }
    return Object.freeze(result)
  }
  return joined(zh, en) as Words<T>
}

/** English has one form for 1 and another one for every other number, also for 0. */
export const plural = (count: number, one: string, other: string): string =>
  count === 1 ? one : other

/** A number that is shown in English: 1,234. Years and identifiers are not such numbers. */
export const grouped = (count: number): string => count.toLocaleString('en-US')

/**
 * What is kept to be shown later: a message, a reason, the name of a dialog. A function gives the
 * words of the language in which it is shown, so a plain text does not fit here.
 */
export type LiveText = () => string
export const textOf = (text: LiveText): string => text()
