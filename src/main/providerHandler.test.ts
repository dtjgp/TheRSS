import { randomBytes } from 'node:crypto'
import { inspect } from 'node:util'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { testModelProviderConnection } from '../core/models/modelGateway'
import {
  ProviderKeyUnreadableError,
  ProviderService,
  type SecretCipher
} from '../core/models/providerService'
import { ResearchRepository } from '../core/storage/researchRepository'
import { UNIFIED_CHANNELS } from '../shared/ipc'
import type { ModelProviderSummary } from '../shared/models'
import type { UnifiedApi } from '../shared/unifiedSettings'
import { FixtureSecretCipher } from './fixtureSecretCipher'
import { NotInTrialError, refuseInTrial } from './notInTrial'
import { createProviderHandlers, summaryForPage } from './providerHandler'
import { registerUnifiedHandlers, type UnifiedHandlerOptions } from './unifiedHandlers'

/** The key of the model service in the main process: M4_CONTRACT.md, section 9 (K1 to K7). */

const newKey = (length = 40) => randomBytes(length).toString('hex').slice(0, length)
const input = {
  name: 'Service',
  protocol: 'openai-compatible',
  baseUrl: 'https://service.example/v1',
  model: 'model-a'
} as const
const answered = () => new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }))

type Event = { readonly window: string | null }
const page: Event = { window: 'main' }

/** What the process printed. It is compared here, so that a failure never shows it. */
let printed: string[]
beforeEach(() => {
  printed = []
  for (const stream of [process.stdout, process.stderr])
    vi.spyOn(stream, 'write').mockImplementation((text) => printed.push(String(text)) > 0)
  for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const)
    vi.spyOn(console, name).mockImplementation((...args) => void printed.push(inspect(args)))
})
afterEach(() => vi.restoreAllMocks())

function start(given: Partial<SecretCipher> = {}) {
  const database = new Database(':memory:')
  const repository = new ResearchRepository(database)
  const real = new FixtureSecretCipher()
  const cipher: SecretCipher = {
    isAvailable: () => real.isAvailable(),
    encrypt: (value) => real.encrypt(value),
    decrypt: (value) => real.decrypt(value),
    ...given
  }
  const provider = new ProviderService(repository, cipher)
  const fetcher = vi.fn<typeof fetch>(async () => answered())
  const window = { isOpen: true }
  const handlers = createProviderHandlers({
    provider,
    test: (profile) => testModelProviderConnection(profile, { fetcher }),
    stillWanted: () => window.isOpen
  })
  const listeners = new Map<string, (event: Event, ...args: unknown[]) => unknown>()
  registerUnifiedHandlers<Event, string>(
    { handle: (channel, listener) => listeners.set(channel, listener), on: () => undefined },
    {
      windowOf: (event) => event.window,
      isOpen: () => window.isOpen,
      provider: () => handlers
    } as Partial<UnifiedHandlerOptions<Event, string>> as UnifiedHandlerOptions<Event, string>
  )
  /** As the page calls it: through the channel, with everything that it checks. */
  const call = <K extends 'saveProvider' | 'testProvider' | 'clearProviderKey'>(
    method: K,
    args: readonly unknown[] = [],
    event = page
  ) => listeners.get(UNIFIED_CHANNELS[method])!(event, ...args) as ReturnType<UnifiedApi[K]>
  const row = () =>
    (database.prepare('SELECT * FROM model_provider').get() ?? null) as Record<
      string,
      unknown
    > | null
  /** The ciphertext as text, or null. */
  const ciphertext = () => (row()?.secret_ciphertext as Buffer | null)?.toString('utf8') ?? null
  const headers = () =>
    fetcher.mock.calls.map(([url, request]) => ({ url: String(url), sent: inspect(request) }))
  return { database, repository, provider, fetcher, window, call, row, ciphertext, headers }
}
type App = ReturnType<typeof start>
const save = (app: App, changes: object = {}) =>
  app.call('saveProvider', [{ ...input, ...changes }])
const cipherOf = async (key: string) => (await new FixtureSecretCipher().encrypt(key)).toString()
const refused = (reason: string, ...fields: string[]) => ({ status: 'refused', reason, fields })

/** Only where a secret was found, never what it is. */
async function expectWithout(app: App, key: string, ...replies: unknown[]): Promise<void> {
  const places = {
    replies: inspect(replies, { depth: null }),
    columns: inspect({ ...app.row(), secret_ciphertext: null }, { depth: null }),
    printed: printed.join('\n')
  }
  const secrets = [key, await cipherOf(key)]
  const found = Object.entries(places)
    .filter(([, text]) => secrets.some((secret) => text.includes(secret)))
    .map(([place]) => place)
  expect(found).toEqual([])
}

describe('the replies about the model service (K1)', () => {
  it('have only the allowed fields, without the key and its ciphertext', async () => {
    const app = start()
    const key = newKey()
    const saved = await save(app, { apiKey: ` ${key} ` })
    const summary = {
      ...{ id: 'default', ...input, hasCredential: true, updatedAt: expect.any(String) }
    }
    expect(saved).toEqual({ status: 'saved', provider: summary })
    expect(app.ciphertext() === (await cipherOf(key))).toBe(true)
    const tested = await app.call('testProvider')
    expect(tested).toEqual({ status: 'connected', testedAt: expect.any(String) })
    const cleared = await app.call('clearProviderKey')
    expect(cleared).toEqual({
      ...{ status: 'cleared', provider: { ...summary, hasCredential: false } }
    })
    expect(app.ciphertext()).toBeNull()
    await expectWithout(app, key, saved, tested, cleared)
  })

  it('hide an old address that can have a secret in it', () => {
    const summary: ModelProviderSummary = {
      ...{ id: 'default', ...input, hasCredential: true, updatedAt: '2026-12-30' }
    }
    expect(summaryForPage(summary)).toEqual(summary)
    for (const baseUrl of ['https://a@b.example', 'https://b.example?x', 'https://b.example#x'])
      expect(summaryForPage({ ...summary, baseUrl })).toEqual({ ...summary, baseUrl: '' })
  })
})

describe('what is stored after each end (K2)', () => {
  it('says that nothing was stored when the encryption failed', async () => {
    const encrypt = () => Promise.reject(new Error('Failed'))
    const app = start({ encrypt })
    expect(await save(app, { apiKey: newKey() })).toEqual({ status: 'not-saved' })
    expect(app.row()).toBeNull()
  })

  it('does not say so after the database was asked to write', async () => {
    const app = start()
    const store = vi.spyOn(app.repository, 'saveModelProvider')
    store.mockImplementationOnce(() => {
      throw new Error('The disk is full')
    })
    expect(await save(app)).toEqual({ status: 'unknown' })
    await save(app, { apiKey: newKey() })
    vi.spyOn(app.repository, 'clearModelProviderCredential').mockImplementationOnce(() => {
      throw new Error('The disk is full')
    })
    expect(await app.call('clearProviderKey')).toEqual({ status: 'unknown' })
  })

  it('knows that nothing was cleared when there is no service or no database', async () => {
    const app = start()
    expect(await app.call('clearProviderKey')).toEqual({ status: 'not-saved' })
    vi.spyOn(app.repository, 'getModelProvider').mockImplementation(() => {
      throw new Error('Closed')
    })
    expect(await app.call('clearProviderKey')).toEqual({ status: 'not-saved' })
    expect(await save(app)).toEqual({ status: 'not-saved' })
    expect(await app.call('testProvider')).toEqual({ status: 'failed' })
  })

  it('stores and sends nothing for a window that was left meanwhile', async () => {
    let release!: () => void
    const held = new Promise<void>((done) => (release = done))
    const real = new FixtureSecretCipher()
    const app = start({
      encrypt: async (value) => held.then(() => real.encrypt(value)),
      decrypt: async (value) => held.then(() => real.decrypt(value))
    })
    const saving = save(app, { apiKey: newKey() })
    app.window.isOpen = false
    release()
    expect(await saving).toEqual({ status: 'not-saved' })
    expect(app.row()).toBeNull()

    app.window.isOpen = true
    await save(app, { apiKey: newKey() })
    const testing = app.call('testProvider')
    app.window.isOpen = false
    expect(await testing).toEqual({ status: 'failed' })
    expect(app.fetcher).not.toHaveBeenCalled()
  })
})

describe('errors that have the key in them (K3)', () => {
  it('leave neither the cipher nor the database', async () => {
    const key = newKey()
    const broken = () => Promise.reject(new Error(`Broken ${key}`, { cause: { key } }))
    for (const given of [{ isAvailable: broken }, { encrypt: broken }]) {
      const app = start(given)
      const reply = await save(app, { apiKey: key })
      expect(reply).toEqual({ status: 'not-saved' })
      await expectWithout(app, key, reply)
    }
    const app = start()
    vi.spyOn(app.repository, 'saveModelProvider').mockImplementation((_, bytes) => {
      throw new Error(`Cannot store ${key} as ${bytes?.toString()}`)
    })
    const reply = await save(app, { apiKey: key })
    expect(reply).toEqual({ status: 'unknown' })
    await expectWithout(app, key, reply)
  })

  it('leave no test, whatever part of it broke', async () => {
    const key = newKey()
    const broken = () => Promise.reject(new Error(`Broken ${key}`))
    const app = start({ decrypt: broken })
    await save(app, { apiKey: key })
    const replies: unknown[] = [await app.call('testProvider')]
    expect(replies).toEqual([{ status: 'refused', reason: 'key-unreadable' }])
    for (const protocol of ['openai-compatible', 'anthropic-compatible'] as const) {
      const other = start()
      await save(other, { protocol, apiKey: key })
      other.fetcher.mockImplementation(broken)
      replies.push(await other.call('testProvider'))
      expect(replies.at(-1)).toEqual({ status: 'network_error', testedAt: expect.any(String) })
      other.fetcher.mockImplementation(async () => new Response(`No: ${key}`, { status: 403 }))
      replies.push(await other.call('testProvider'))
      expect(replies.at(-1)).toMatchObject({ status: 'authentication_failed' })
      await expectWithout(other, key, replies)
    }
    await expectWithout(app, key, replies)
  })
})

/** M5_CONTRACT.md, section 8 (SW10). */
describe('a stored key that the system does not give back', () => {
  it('stays byte by byte, and the test sends and tells nothing', async () => {
    const key = newKey()
    const decrypt = () => Promise.reject(new Error(`errSecAuthFailed ${key}`))
    const app = start({ decrypt })
    await save(app, { apiKey: key })
    const before = app.row()
    const profile = vi.spyOn(app.provider, 'getExecutionProfile')
    const reply = await app.call('testProvider')
    expect(reply).toEqual({ status: 'refused', reason: 'key-unreadable' })
    await expect(profile.mock.results[0]!.value).rejects.toBeInstanceOf(ProviderKeyUnreadableError)
    expect(app.row()).toEqual(before)
    expect(app.fetcher).not.toHaveBeenCalled()
    await expectWithout(app, key, reply)
    expect([inspect(reply), ...printed].join()).not.toContain('errSec')
  })

  it('gives no reason to a window that was left meanwhile', async () => {
    const app = start({
      decrypt: async () => {
        app.window.isOpen = false
        throw new Error('errSecAuthFailed')
      }
    })
    await save(app, { apiKey: newKey() })
    expect(await app.call('testProvider')).toEqual({ status: 'failed' })
    expect(app.fetcher).not.toHaveBeenCalled()
  })

  it('is encrypted again once when the system asks for that, and can be read after it (R4)', async () => {
    const key = newKey()
    /** Both generations can be reversed. The first byte says which one it is. */
    let generation = 1
    const change = (bytes: Buffer, by: number) =>
      Buffer.from(bytes.map((byte) => byte ^ (0x50 + by)))
    const encrypt = vi.fn(async (value: string) =>
      Buffer.concat([Buffer.from([generation]), change(Buffer.from(value), generation)])
    )
    const app = start({
      encrypt,
      decrypt: async (bytes) => ({
        value: change(bytes.subarray(1), bytes[0]!).toString(),
        shouldReEncrypt: bytes[0] !== generation
      })
    })
    const stored = () => (app.row()?.secret_ciphertext as Buffer).toString('hex')
    await save(app, { apiKey: key })
    const first = stored()
    generation = 2
    expect(await app.call('testProvider')).toMatchObject({ status: 'connected' })
    const second = stored()
    expect([first.slice(0, 2), second.slice(0, 2)]).toEqual(['01', '02'])
    expect(await app.call('testProvider')).toMatchObject({ status: 'connected' })
    expect(app.headers().map(({ sent }) => sent.includes(key))).toEqual([true, true])
    expect(stored() === second).toBe(true)
    expect(encrypt).toHaveBeenCalledTimes(2)
  })
})

describe('who may send a key and how long it is (K6)', () => {
  it('refuses every other sender without an effect', async () => {
    const app = start()
    const other: Event = { window: null }
    const key = newKey()
    const reply = await app.call('saveProvider', [{ ...input, apiKey: key }], other)
    expect(reply).toEqual({ status: 'not-saved' })
    expect(app.row()).toBeNull()
    await save(app, { apiKey: key })
    expect(await app.call('clearProviderKey', [], other)).toEqual({ status: 'not-saved' })
    expect(app.ciphertext()).not.toBeNull()
    expect(await app.call('testProvider', [], other)).toEqual({ status: 'failed' })
    expect(app.fetcher).not.toHaveBeenCalled()
  })

  it('takes 1 to 20,000 characters without the spaces around them', async () => {
    const app = start()
    for (const length of [1, 20_000]) {
      const key = newKey(length)
      expect(await save(app, { apiKey: `  ${key}\n` })).toMatchObject({ status: 'saved' })
      expect(app.ciphertext() === (await cipherOf(key))).toBe(true)
    }
    const before = app.row()
    for (const apiKey of [newKey(20_001), '', '  '])
      expect(await save(app, { name: 'Other', apiKey })).toEqual(refused('invalid', 'apiKey'))
    expect(app.row()).toEqual(before)
  })

  it('keeps the stored key when none is sent', async () => {
    const app = start()
    await save(app, { apiKey: newKey() })
    const before = app.ciphertext()
    for (const changes of [{ name: 'Other' }, { model: 'model-b', apiKey: undefined }])
      expect(await save(app, changes)).toMatchObject({ provider: { hasCredential: true } })
    expect(app.ciphertext()).toBe(before)
  })

  it('refuses a key that cannot be encrypted, and stores the rest without a key', async () => {
    const app = start({ isAvailable: async () => false })
    expect(await save(app, { apiKey: newKey() })).toEqual(refused('no-encryption'))
    expect(app.row()).toBeNull()
    expect(await save(app)).toMatchObject({ status: 'saved', provider: { hasCredential: false } })
  })

  it.each([
    ['nothing', undefined],
    ['a text', 'text'],
    ['a missing field', { name: 'Name' }],
    ['another protocol', { ...input, protocol: 'other' }],
    ['a field that nobody knows', { ...input, secret: 'value' }],
    ['a key that is no text', { ...input, apiKey: 12 }]
  ])('refuses %s', async (_, candidate) => {
    const app = start()
    expect(await app.call('saveProvider', [candidate])).toEqual(refused('invalid'))
    expect(app.row()).toBeNull()
  })
})

describe('the address and the other fields (K7)', () => {
  it('never sends an old key to another address or another kind of service', async () => {
    const app = start()
    const old = newKey()
    await save(app, { apiKey: old })
    const before = app.row()
    for (const changes of [
      { baseUrl: 'https://other.example/v1' },
      { protocol: 'anthropic-compatible' }
    ])
      expect(await save(app, changes)).toEqual(refused('key-required', 'apiKey'))
    expect(app.row()).toEqual(before)
    const next = newKey()
    await save(app, { baseUrl: 'https://other.example/v1', apiKey: next })
    await app.call('testProvider')
    const sent = app.headers()
    expect(sent.map(({ url }) => new URL(url).host)).toEqual(['other.example'])
    expect(sent.map(({ sent: text }) => [text.includes(next), text.includes(old)])).toEqual([
      [true, false]
    ])
  })

  it('refuses an address with a user name, a query or a fragment, and names the field only', async () => {
    const app = start()
    for (const baseUrl of [
      ...['https://user:word@a.example', 'https://a.example/v1?key=x', 'https://a.example/#x'],
      ...['http://a.example', 'a.example', '', `https://a.example/${'x'.repeat(2_000)}`]
    ])
      expect(await save(app, { baseUrl, apiKey: newKey() })).toEqual(refused('invalid', 'baseUrl'))
    const wrong = { name: ' ', baseUrl: 'no', model: 'x'.repeat(201), apiKey: '' }
    expect(await save(app, wrong)).toEqual(refused('invalid', 'name', 'baseUrl', 'model', 'apiKey'))
    expect(app.row()).toBeNull()
  })

  it('refuses the key in another field and gives back no value', async () => {
    const app = start()
    const key = newKey()
    const changes = {
      ...{ name: `My ${key}`, baseUrl: `https://a.example/${key}`, model: key, apiKey: ` ${key} ` }
    }
    const reply = await save(app, changes)
    expect(reply).toEqual(refused('contains-key', 'name', 'baseUrl', 'model'))
    // It comes first, so that the page empties the field also when something else is wrong.
    const both = await save(app, { name: key, baseUrl: 'no', apiKey: key })
    expect(both).toEqual(refused('contains-key', 'name'))
    expect(app.row()).toBeNull()
    await expectWithout(app, key, reply, both)
    const short = newKey(7)
    expect(await save(app, { name: short, apiKey: short })).toMatchObject({ status: 'saved' })
  })

  it('does not test an address that the page does not get', async () => {
    const app = start()
    expect(await app.call('testProvider')).toEqual({ status: 'refused', reason: 'no-provider' })
    // The old interface takes such an address, and its services go on with it.
    await app.provider.save({ ...input, baseUrl: 'https://a.example/v1?key=x', apiKey: newKey() })
    expect(await app.call('testProvider')).toEqual({ status: 'refused', reason: 'no-provider' })
    expect(app.fetcher).not.toHaveBeenCalled()
    expect(await app.provider.getExecutionProfile()).toMatchObject({
      baseUrl: 'https://a.example/v1?key=x'
    })
  })
})

describe('an isolated trial', () => {
  it('refuses all three and says so where the page can show it', async () => {
    const provider = {
      getSummary: () => ({ id: 'trial', ...input, hasCredential: false, updatedAt: '2026' }),
      getExecutionProfile: async () => ({ ...input, apiKey: null }),
      save: refuseInTrial,
      clearCredential: refuseInTrial
    } as unknown as ProviderService
    const test = () => Promise.reject(new NotInTrialError())
    const handlers = createProviderHandlers({ provider, test, stillWanted: () => true })
    expect(await handlers.saveProvider(input)).toEqual(refused('trial'))
    expect(await handlers.testProvider()).toEqual({ status: 'refused', reason: 'trial' })
    expect(await handlers.clearProviderKey()).toEqual({ status: 'not-saved' })
  })
})
