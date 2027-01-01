// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppServices } from '../app/services'
import { messageCopy } from '../copy/common'
import { setLanguage, textOf } from '../copy/language'
import { flush } from '../today/fakeReader.testSupport'
import { FakeDiscover, resultItem, snapshotOf } from './discover.testSupport'
import * as shownPage from './discoverPage.testSupport'

/** LA8 for a running search, and SW10: the key of the service cannot be read. */

const NEW = snapshotOf('two', 'new question', [resultItem('2612.00002')])
let fake: FakeDiscover
let services: AppServices
const message = () => services.shell.getSnapshot().message!
const state = () => services.discover.getSnapshot()
const ask = (question: string) => {
  services.discover.setQuestion(question)
  services.discover.submit()
}
/** As the interface to the main process passes it on. */
const unreadable = () => {
  throw new Error(
    "Error invoking remote method 'discover:search': ProviderKeyUnreadableError: The stored provider key could not be read"
  )
}

beforeEach(async () => {
  fake = new FakeDiscover()
  services = fake.services()
  services.discover.subscribe(() => undefined)
  services.discover.start()
  await flush()
})
afterEach(() => setLanguage('zh'))

describe('a search while the language changes', () => {
  it('ends in the new language, with its button', async () => {
    fake.search.auto = null
    ask('new question')
    setLanguage('en')
    fake.search.last.reply(NEW)
    await flush()
    expect(textOf(message().text)).toBe('Search done: 1 result')
    const action = message().action as { readonly label: () => string }
    expect(textOf(action.label)).toBe('View')
    setLanguage('zh')
    expect([textOf(message().text), textOf(action.label)]).toEqual(['检索完成：1 条结果', '查看'])
  })

  it('fails in the new language', async () => {
    fake.search.auto = null
    ask('new question')
    setLanguage('en')
    fake.search.last.fail()
    await flush()
    expect(textOf(message().text)).toBe(
      'No search plan was made. Your question and choices are kept.'
    )
  })
})

describe('SW10: the stored key cannot be read', () => {
  it.each(['zh', 'en'] as const)('tells it on another page (%s)', async (language) => {
    setLanguage(language)
    fake.search.auto = unreadable
    ask('new question')
    await flush()
    expect(textOf(message().text)).toBe(messageCopy.keyUnreadable)
    expect(state().problem).toBe('key')
    // The question is kept, and the same search can be sent again.
    expect(state().draft.text).toBe('new question')
    fake.search.auto = () => NEW
    services.discover.searchAgain()
    await flush()
    expect([state().problem, state().session?.snapshot.id]).toEqual([null, 'two'])
  })

  it('shows it on the page in both languages, and never the error itself', async () => {
    shownPage.resetPage()
    shownPage.fake.search.auto = unreadable
    const view = await shownPage.show()
    await shownPage.ask('new question')
    await shownPage.settle()
    expect(screen.getByText(messageCopy.keyUnreadable)).toBeVisible()
    act(() => setLanguage('en'))
    view.rerender(shownPage.page(true))
    expect(document.body).toHaveTextContent('Can’t read the saved key.')
    expect(document.body).not.toHaveTextContent(/stored provider key|remote method/u)
  })
})
