import { describe, expect, it } from 'vitest'
import { UNIFIED_CHANNELS } from './ipc'
import {
  DEFAULT_UI_PREFERENCES,
  UI_LANGUAGES,
  fieldsWithKey,
  leaveAnswerSchema,
  saveProviderResultSchema,
  saveWikiPathResultSchema,
  testProviderResultSchema,
  uiEnvironmentSchema,
  uiPreferenceChangeSchema,
  uiPreferencesSchema,
  unifiedReplySchemas
} from './unifiedSettings'

const input = { name: 'Service', baseUrl: 'https://example.org/v1', model: 'model' }

describe('fieldsWithKey', () => {
  const key = 'k-7f3a91'

  it('names every field that has the whole key, without spaces around it', () => {
    const all = { name: `my ${key}`, baseUrl: `https://example.org/${key}`, model: key }
    expect(fieldsWithKey({ ...all, apiKey: `  ${key}\n` })).toEqual(['name', 'baseUrl', 'model'])
    expect(fieldsWithKey({ ...input, model: `x${key}y`, apiKey: key })).toEqual(['model'])
  })

  it('checks a key of 8 characters and no shorter one', () => {
    expect(key).toHaveLength(8)
    expect(fieldsWithKey({ ...input, name: key, apiKey: key })).toEqual(['name'])
    expect(fieldsWithKey({ ...input, name: 'k-7f3a9', apiKey: 'k-7f3a9' })).toEqual([])
    // The spaces do not make a short key longer.
    expect(fieldsWithKey({ ...input, name: 'k-7f3a9', apiKey: ' k-7f3a9 ' })).toEqual([])
  })

  it('compares the whole value only, and nothing without a key', () => {
    expect(fieldsWithKey({ ...input, name: key.slice(0, 7), apiKey: key })).toEqual([])
    expect(fieldsWithKey({ ...input, name: key.toUpperCase(), apiKey: key })).toEqual([])
    expect(fieldsWithKey(input)).toEqual([])
    expect(fieldsWithKey({ ...input, apiKey: '' })).toEqual([])
  })
})

describe('the preferences', () => {
  it.each([0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5])('accept the zoom %d', (zoom) => {
    expect(uiPreferencesSchema.parse({ ...DEFAULT_UI_PREFERENCES, zoom }).zoom).toBe(zoom)
  })

  it.each([0.7, 1.6, 1.25, Number.NaN, '1'])('refuse the zoom %s', (zoom) => {
    expect(uiPreferencesSchema.safeParse({ ...DEFAULT_UI_PREFERENCES, zoom }).success).toBe(false)
  })

  it('change one known field at a time, and never the zoom', () => {
    expect(uiPreferenceChangeSchema.safeParse({ theme: 'dark' }).success).toBe(true)
    expect(uiPreferenceChangeSchema.safeParse({ defaultRunner: 'auto' }).success).toBe(true)
    expect(uiPreferenceChangeSchema.safeParse({ language: 'en' }).success).toBe(true)
    for (const change of [
      {},
      { theme: 'blue' },
      { language: 'fr' },
      { language: 'en', theme: 'dark' },
      { zoom: 1 },
      { theme: 'dark', defaultRunner: 'auto' }
    ])
      expect(uiPreferenceChangeSchema.safeParse(change).success).toBe(false)
  })
})

it('begins in Chinese, and has the languages of the contract', () => {
  expect(DEFAULT_UI_PREFERENCES.language).toBe('zh')
  expect(UI_LANGUAGES).toEqual(['zh', 'en'])
  // Only the file at the start is read with tolerance, not a message of the page.
  for (const language of ['fr', 3, undefined])
    expect(uiPreferencesSchema.safeParse({ ...DEFAULT_UI_PREFERENCES, language }).success).toBe(
      false
    )
})

describe('the replies', () => {
  const provider = {
    ...{ id: 'default', name: 'Service', protocol: 'openai-compatible' },
    ...{ baseUrl: 'https://example.org', model: 'model', hasCredential: true },
    updatedAt: '2026-12-30T00:00:00.000Z'
  }

  it('have no place for a key', () => {
    expect(saveProviderResultSchema.safeParse({ status: 'saved', provider }).success).toBe(true)
    for (const extra of [{ apiKey: 'x' }, { secretCiphertext: 'x' }, { keyLength: 3 }])
      expect(
        saveProviderResultSchema.safeParse({ status: 'saved', provider: { ...provider, ...extra } })
          .success
      ).toBe(false)
    expect(
      saveProviderResultSchema.safeParse({
        ...{ status: 'refused', reason: 'invalid', fields: ['model'] },
        value: 'x'
      }).success
    ).toBe(false)
  })

  it('accept a region of the system, also with its clock', () => {
    const environment = {
      ...{ preferences: DEFAULT_UI_PREFERENCES, mode: 'normal' },
      ...{ canWriteWiki: true, canRefreshSources: false }
    }
    for (const locale of ['zh-CN', 'en-US-u-hc-h23'])
      expect(uiEnvironmentSchema.safeParse({ ...environment, locale }).success).toBe(true)
    for (const locale of ['', 'not a locale'])
      expect(uiEnvironmentSchema.safeParse({ ...environment, locale }).success).toBe(false)
  })

  it('say that a stored key cannot be read, and nothing more', () => {
    const reply = { status: 'refused', reason: 'key-unreadable' }
    expect(testProviderResultSchema.safeParse(reply).success).toBe(true)
    expect(testProviderResultSchema.safeParse({ ...reply, message: 'x' }).success).toBe(false)
  })

  it('tell a stored folder without a check from an unknown result', () => {
    for (const reply of [
      { status: 'unselected' },
      { status: 'unchecked', path: '/Users/x/wiki' },
      { status: 'unchecked', path: null },
      { status: 'not-saved' },
      { status: 'unknown' }
    ])
      expect(saveWikiPathResultSchema.safeParse(reply).success).toBe(true)
    expect(saveWikiPathResultSchema.safeParse({ status: 'failed' }).success).toBe(false)
  })

  it('exist for every method with a channel', () => {
    const { leave, answerLeave, ...calls } = UNIFIED_CHANNELS
    expect(Object.keys(calls).sort()).toEqual(Object.keys(unifiedReplySchemas).sort())
    const channels = [leave, answerLeave, ...Object.values(calls)]
    expect(channels.every((channel) => channel.startsWith('unified:'))).toBe(true)
    expect(new Set(channels).size).toBe(channels.length)
  })

  it('of the page before a window closes say only yes or no', () => {
    const answer = { requestId: '1', notes: true, settings: false, saving: false }
    expect(leaveAnswerSchema.safeParse(answer).success).toBe(true)
    expect(leaveAnswerSchema.safeParse({ ...answer, notes: 2 }).success).toBe(false)
    expect(leaveAnswerSchema.safeParse({ ...answer, text: 'note' }).success).toBe(false)
  })
})
