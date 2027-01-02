import { describe, expect, it } from 'vitest'
import type { UnifiedApi } from '../../../../shared/unifiedSettings'
import { refuse } from '../today/fakeMethod.testSupport'
import { fakeUnified } from './unified.testSupport'
import { createUnifiedCalls, type UnifiedCalls } from './unifiedApi'

const input = {
  ...{ name: 'Service', protocol: 'openai-compatible', baseUrl: 'https://one.example' },
  model: 'model'
} as const
const calls: readonly (readonly [keyof UnifiedCalls, readonly unknown[], unknown, unknown])[] = [
  ['getEnvironment', [], null, null],
  ['savePreference', [{ theme: 'dark' }], 'unknown', 'not-saved'],
  ['getStatistics', [{ days: 7 }], 'failed', 'failed'],
  ['saveProvider', [input], 'unknown', 'not-saved'],
  ['testProvider', [], 'failed', 'failed'],
  ['clearProviderKey', [], 'unknown', 'not-saved'],
  ['getWiki', [], 'failed', 'failed'],
  ['saveWikiPath', [null], 'unknown', 'not-saved']
]
const call = (api: UnifiedApi | undefined, name: keyof UnifiedCalls, args: readonly unknown[]) =>
  (createUnifiedCalls(api)[name] as (...args: readonly unknown[]) => Promise<unknown>)(...args)
const answer = (status: unknown) => (status === null ? null : { status })

describe.each(calls)('%s', (name, args, lost, missing) => {
  it('has a fixed result for a lost and for an invalid reply', async () => {
    const broken = [refuse, () => Promise.reject(new Error('private')), async () => undefined]
    const invalid = async () => ({ status: 'saved', apiKey: 'private' })
    for (const reply of [...broken, invalid])
      expect(await call(fakeUnified({}, { [name]: reply }).api, name, args)).toEqual(answer(lost))
  })

  it('sent nothing when there is no interface', async () => {
    expect(await call(undefined, name, args)).toEqual(answer(missing))
  })
})

it('passes a valid reply on', async () => {
  const { api, save } = fakeUnified({ locale: 'it-IT' })
  expect(await createUnifiedCalls(api).getEnvironment()).toMatchObject({ locale: 'it-IT' })
  expect(await createUnifiedCalls(api).savePreference({ theme: 'dark' })).toMatchObject({
    ...{ status: 'saved', preferences: { theme: 'dark' } }
  })
  expect(save.last.args).toEqual({ theme: 'dark' })
})
