import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clockTime, setClock } from '../copy/clock'
import { currentLanguage, onLanguageChange, setLanguage } from '../copy/language'
import { flush } from '../today/fakeMethod.testSupport'
import { createPreferences } from './preferences'
import { createSettingWrites } from './settingWrites'
import { fakeUnified } from './unified.testSupport'
import { createUnifiedCalls } from './unifiedApi'

function setup(given: Parameters<typeof fakeUnified>[0] = {}) {
  const fake = fakeUnified(given)
  const writes = createSettingWrites()
  const preferences = createPreferences(createUnifiedCalls(fake.api), writes)
  return {
    ...{ fake, preferences, state: () => writes.of('preferences') },
    reread: () => writes.reread('preferences'),
    theme: () => preferences.getSnapshot().environment?.preferences.theme
  }
}
let f: ReturnType<typeof setup>
beforeEach(() => (f = setup()))
afterEach(() => {
  setClock('zh-CN')
  setLanguage('zh')
})

describe('the preferences in the page', () => {
  it('are read once, and set the clock before anyone hears of them', async () => {
    f = setup({ locale: 'en-US' })
    const clocks: string[] = []
    f.preferences.subscribe(() => clocks.push(clockTime(new Date(2026, 11, 20, 15, 0))))
    const [one, two] = await Promise.all([f.preferences.first(), f.preferences.first()])
    expect(one).toBe(two)
    expect(f.fake.read.count).toBe(1)
    expect(clocks).toEqual(['下午3:00'])
  })

  it('can be read again after a failure', async () => {
    f.fake.read.auto = null
    void f.preferences.first()
    f.fake.read.last.fail()
    await flush()
    expect(f.preferences.getSnapshot()).toEqual({ phase: 'failed', environment: null })
    const again = f.preferences.retry()
    expect(f.preferences.getSnapshot().phase).toBe('loading')
    f.fake.read.last.reply(await fakeUnified().api.getEnvironment())
    expect(await again).toBe(true)
    expect(f.preferences.getSnapshot().phase).toBe('ready')
  })

  it('change only to what the main process returns', async () => {
    await f.preferences.first()
    f.fake.save.auto = null
    void f.preferences.save({ theme: 'dark' })
    // The group has one file, so the other field waits for the user.
    void f.preferences.save({ defaultRunner: 'claude' })
    expect(f.fake.save.count).toBe(1)
    expect([f.theme(), f.state()]).toEqual([
      'system',
      { phase: 'saving', item: 'theme', isLong: false }
    ])
    // The zoom changed in the menu meanwhile, and the file keeps both.
    const preferences = { theme: 'dark', zoom: 1.3, defaultRunner: 'auto', language: 'zh' } as const
    f.fake.save.last.reply({ status: 'saved', preferences })
    await flush()
    expect(f.preferences.getSnapshot().environment?.preferences).toEqual(preferences)
    expect(f.state()).toEqual({ phase: 'saved', item: 'theme' })
  })

  it('stay as they are when nothing was saved', async () => {
    await f.preferences.first()
    f.fake.save.auto = () => ({ status: 'not-saved' })
    await f.preferences.save({ theme: 'dark' })
    expect([f.theme(), f.state().phase, f.fake.read.count]).toEqual(['system', 'not-saved', 1])
  })

  it('are read again when the reply was lost', async () => {
    await f.preferences.first()
    f.fake.save.auto = null
    const saving = f.preferences.save({ defaultRunner: 'codex' })
    f.fake.change({
      preferences: { theme: 'light', zoom: 1, defaultRunner: 'codex', language: 'zh' }
    })
    f.fake.save.last.fail()
    await saving
    expect([f.theme(), f.state()]).toEqual(['light', { phase: 'unknown', item: 'defaultRunner' }])
    f.fake.read.auto = () => Promise.reject(new Error('private'))
    const next = f.preferences.save({ theme: 'dark' })
    f.fake.save.last.fail()
    await next
    // The last known values stay in view, but the group is blocked.
    expect([f.theme(), f.state().phase]).toEqual(['light', 'unread'])
  })
})

describe('the language in the page (LA1, LA3)', () => {
  const english = { theme: 'system', zoom: 1, defaultRunner: 'auto', language: 'en' } as const
  const known = () => [
    currentLanguage(),
    f.preferences.getSnapshot().environment?.preferences.language
  ]

  it('is set by the first answer, before anyone hears of it', async () => {
    f = setup({ preferences: english })
    const seen: string[] = []
    f.preferences.subscribe(() => seen.push(currentLanguage()))
    await f.preferences.first()
    expect(seen).toEqual(['en'])
  })

  it('changes once and only when it was saved', async () => {
    await f.preferences.first()
    const changed = vi.fn()
    const stop = onLanguageChange(changed)
    f.fake.save.auto = null
    const saving = f.preferences.save({ language: 'en' })
    await flush()
    expect(known()).toEqual(['zh', 'zh'])
    f.fake.save.last.reply({ status: 'saved', preferences: english })
    await saving
    expect([known(), changed.mock.calls.length]).toEqual([['en', 'en'], 1])
    f.fake.save.auto = () => ({ status: 'not-saved' })
    await f.preferences.save({ language: 'zh' })
    expect([known(), f.state().phase, changed.mock.calls.length]).toEqual([
      ...[['en', 'en'], 'not-saved', 1]
    ])
    stop()
  })

  it.each([
    ['was stored', 'en'],
    ['was not stored', 'zh']
  ] as const)('is the stored one after a lost reply: it %s', async (_name, language) => {
    await f.preferences.first()
    f.fake.save.auto = null
    const saving = f.preferences.save({ language: 'en' })
    f.fake.change({ preferences: { ...english, language } })
    f.fake.save.last.fail()
    await saving
    expect([known(), f.state()]).toEqual([
      [language, language],
      { phase: 'unknown', item: 'language' }
    ])
  })

  it('stays while nobody can read it, and is the stored one after “read again”', async () => {
    await f.preferences.first()
    const { auto } = f.fake.read
    f.fake.save.auto = null
    f.fake.read.auto = () => Promise.reject(new Error('private'))
    const saving = f.preferences.save({ language: 'en' })
    f.fake.change({ preferences: english })
    f.fake.save.last.fail()
    await saving
    expect([known(), f.state().phase]).toEqual([['zh', 'zh'], 'unread'])
    await f.preferences.save({ theme: 'dark' })
    expect(f.fake.save.count).toBe(1)
    f.fake.read.auto = auto
    await f.reread()
    expect([known(), f.state().phase]).toEqual([['en', 'en'], 'unknown'])
  })

  it('does not go back with a read that was sent before the save', async () => {
    await f.preferences.first()
    const old = await f.fake.api.getEnvironment()
    f.fake.read.auto = null
    const reading = f.preferences.retry()
    await f.preferences.save({ language: 'en' })
    f.fake.read.last.reply(old)
    await reading
    expect(known()).toEqual(['en', 'en'])
  })
})
