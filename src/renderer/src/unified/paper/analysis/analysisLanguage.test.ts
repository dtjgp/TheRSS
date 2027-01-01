// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeApi, pressStar } from '../../app/services.testSupport'
import { createServices, type AppServices } from '../../app/services'
import { messageCopy } from '../../copy/common'
import { setLanguage, textOf } from '../../copy/language'
import { FakeReader, flush } from '../../today/fakeReader.testSupport'
import { FakeAnalyses, ITEM, keyOf, OTHER, target, TITLE, versionOf } from './analysis.testSupport'

/** LA8 for a running analysis, and SW10: the key of the service cannot be read. */

let fake: FakeAnalyses
let reader: FakeReader
let app: AppServices
const message = () => app.shell.getSnapshot().message
const shown = () => textOf(message()!.text)
const run = () => app.analysis.getSnapshot().runs.get(ITEM)
/** As the interface to the main process passes it on. */
const unreadable = () => {
  throw new Error(
    "Error invoking remote method 'models:analyze-discover-result': ProviderKeyUnreadableError: The stored provider key could not be read"
  )
}

beforeEach(() => {
  fake = new FakeAnalyses()
  reader = new FakeReader()
  fake.feed(reader.library)
  app = createServices(fakeApi(reader, fake.api))
})
afterEach(() => setLanguage('zh'))

describe('an analysis while the language changes', () => {
  it('ends in the new language, with its button', async () => {
    fake.fromSession.auto = null
    app.analysis.start(target(), 'claude')
    await flush()
    setLanguage('en')
    fake.fromSession.last.reply(fake.add(ITEM))
    await flush()
    expect(shown()).toBe(`Analysis done: ${TITLE}`)
    const action = message()!.action as { readonly label: () => string }
    expect(textOf(action.label)).toBe('View')
    setLanguage('zh')
    expect([shown(), textOf(action.label)]).toEqual([`分析已完成：${TITLE}`, '查看'])
  })

  it('fails in the new language', async () => {
    fake.fromSession.auto = null
    app.analysis.start(target(), 'claude')
    await flush()
    setLanguage('en')
    fake.fromSession.last.fail()
    await flush()
    expect(shown()).toBe('The analysis did not finish. Try again.')
  })

  it('keeps why nothing was sent, not its words', async () => {
    reader.library.put(keyOf(ITEM), { versions: [versionOf(ITEM)] })
    fake.record.auto = null
    app.analysis.start(target(ITEM, { shows: 'stored' }), 'claude')
    await pressStar(app, { itemId: OTHER, workKey: keyOf(OTHER) })
    fake.record.last.reply({
      ...{ kind: 'saved' },
      item: { id: ITEM, source: 'arxiv', title: TITLE, summary: '' }
    } as never)
    await flush()
    const { unsent } = run()!
    expect(textOf(unsent!)).toBe('这个版本没有保存摘要，没有开始分析。')
    setLanguage('en')
    expect(textOf(unsent!)).toBe(
      'The analysis did not start because no abstract of this version is saved.'
    )
  })
})

describe('SW10: the stored key cannot be read', () => {
  it.each(['zh', 'en'] as const)('says so, and never the error itself (%s)', async (language) => {
    setLanguage(language)
    fake.fromSession.auto = unreadable
    app.analysis.start(target(), 'model-provider')
    await flush()
    expect(shown()).toBe(messageCopy.keyUnreadable)
    expect(textOf(run()!.unsent!)).toBe(messageCopy.keyUnreadable)
    expect(run()!.phase).toBe('failed')
    expect(shown()).not.toMatch(/stored provider key|remote method/u)
    expect(fake.fromSession.count).toBe(1)
  })

  it('is another reason than every other failure', async () => {
    fake.fromSession.auto = () => {
      throw new Error('The stored provider key could not be read: /private/path')
    }
    app.analysis.start(target(), 'model-provider')
    await flush()
    expect(shown()).toBe('分析没有完成。请重试。')
    expect(run()).toEqual({ phase: 'failed' })
  })
})
