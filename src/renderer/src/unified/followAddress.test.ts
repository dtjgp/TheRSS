// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { followAddress } from './followAddress'
import { currentLanguage, setLanguage } from './copy/language'

let stop = () => {}
const open = (query: string) => {
  history.replaceState(null, '', `/unified.html${query}`)
  stop = followAddress()
}
afterEach(() => {
  stop()
  setLanguage('zh')
})

describe('the language in the address of the page (LA1)', () => {
  it.each([
    ['?lang=en', 'en', 'en'],
    ['?lang=zh', 'zh', 'zh-CN'],
    ['?trial=1&lang=en', 'en', 'en'],
    ['?lang=fr', 'zh', 'zh-CN'],
    ['?lang=EN', 'zh', 'zh-CN'],
    ['', 'zh', 'zh-CN']
  ])('%s starts in %s', (query, language, name) => {
    setLanguage('en')
    open(query)
    expect([currentLanguage(), document.documentElement.lang]).toEqual([language, name])
  })

  it('follows every change, so that the page loads again with it', () => {
    open('?trial=1&lang=zh#top')
    const { length } = history
    setLanguage('en')
    expect(location.search).toBe('?trial=1&lang=en')
    expect([location.hash, history.length]).toEqual(['#top', length])
    setLanguage('zh')
    expect(location.search).toBe('?trial=1&lang=zh')
  })
})
