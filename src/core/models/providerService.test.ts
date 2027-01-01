import { inspect } from 'node:util'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { AnalysisService } from '../analysis/analysisService'
import { DiscoverPlannerService } from '../discover/discoverPlanner'
import { ResearchRepository } from '../storage/researchRepository'
import {
  ProviderKeyUnreadableError,
  ProviderService,
  type DecryptedSecret,
  type SecretCipher
} from './providerService'

const placeholderCredential = ['test', 'credential'].join('-')
const existingPlaceholder = ['existing', 'placeholder'].join('-')
const replacementPlaceholder = ['replacement', 'placeholder'].join('-')

/** Resolves on a later task, like Electron's asynchronous safeStorage. */
const later = <T>(value: T): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(value), 0))

/** Lets pending fake-cipher work run for several event-loop turns. */
const flush = async (): Promise<void> => {
  for (let turn = 0; turn < 10; turn += 1) await later(undefined)
}

interface Gate {
  readonly promise: Promise<void>
  open(): void
}

function gate(): Gate {
  let open!: () => void
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

/** Ciphertext prefixed `legacy:` decrypts with Electron's rotated-key signal. */
class FakeSecretCipher implements SecretCipher {
  readonly #gates = new Map<string, Gate>()
  failEncrypt = false

  constructor(private readonly available = true) {}

  /** Holds `encrypt(value)` until the returned gate opens. */
  hold(value: string): Gate {
    const held = gate()
    this.#gates.set(value, held)
    return held
  }

  isAvailable(): Promise<boolean> {
    return later(this.available)
  }

  async encrypt(value: string): Promise<Buffer> {
    await this.#gates.get(value)?.promise
    if (this.failEncrypt) throw new Error('Fake encryption failure')
    return later(Buffer.from(`encrypted:${value}`, 'utf8'))
  }

  decrypt(value: Buffer): Promise<DecryptedSecret> {
    const text = value.toString('utf8')
    return later({
      value: text.replace(/^(encrypted|legacy):/, ''),
      shouldReEncrypt: text.startsWith('legacy:')
    })
  }
}

const provider = {
  name: 'Provider',
  protocol: 'openai-compatible',
  baseUrl: 'https://example.net/v1',
  model: 'model-a'
} as const

function storedCiphertext(database: Database.Database): string | null {
  const row = database
    .prepare('SELECT secret_ciphertext FROM model_provider WHERE id = ?')
    .get('default') as { secret_ciphertext: Buffer | null }
  return row.secret_ciphertext?.toString('utf8') ?? null
}

function seedLegacyCredential(repository: ResearchRepository, updatedAt: string): void {
  repository.saveModelProvider(
    { id: 'default', ...provider, updatedAt },
    Buffer.from(`legacy:${existingPlaceholder}`, 'utf8')
  )
}

describe('ProviderService', () => {
  it('stores only encrypted credentials and returns non-secret settings', async () => {
    const database = new Database(':memory:')
    const repository = new ResearchRepository(database)
    const service = new ProviderService(repository, new FakeSecretCipher())

    const summary = await service.save(
      {
        name: 'DeepSeek',
        protocol: 'openai-compatible',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        apiKey: placeholderCredential
      },
      '2026-08-15T12:00:00.000Z'
    )

    expect(summary).toEqual({
      id: 'default',
      name: 'DeepSeek',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      hasCredential: true,
      updatedAt: '2026-08-15T12:00:00.000Z'
    })
    expect(JSON.stringify(service.getSummary())).not.toContain(placeholderCredential)
    const stored = database
      .prepare('SELECT secret_ciphertext FROM model_provider WHERE id = ?')
      .get('default') as { secret_ciphertext: Buffer }
    expect(stored.secret_ciphertext.toString('utf8')).toBe(`encrypted:${placeholderCredential}`)
    await expect(service.getExecutionProfile()).resolves.toMatchObject({
      apiKey: placeholderCredential
    })
    repository.close()
  })

  it('preserves an existing credential when settings are edited without a new key', async () => {
    const repository = new ResearchRepository(new Database(':memory:'))
    const service = new ProviderService(repository, new FakeSecretCipher())
    await service.save({
      name: 'Provider',
      protocol: 'openai-compatible',
      baseUrl: 'https://example.net/v1',
      model: 'model-a',
      apiKey: existingPlaceholder
    })

    await service.save({
      name: 'Provider renamed',
      protocol: 'openai-compatible',
      baseUrl: 'https://example.net/v1',
      model: 'model-b'
    })

    await expect(service.getExecutionProfile()).resolves.toMatchObject({
      name: 'Provider renamed',
      model: 'model-b',
      apiKey: existingPlaceholder
    })
    repository.close()
  })

  it('clears an existing credential without changing provider metadata', async () => {
    const repository = new ResearchRepository(new Database(':memory:'))
    const service = new ProviderService(repository, new FakeSecretCipher())
    await service.save({
      name: 'Provider',
      protocol: 'openai-compatible',
      baseUrl: 'https://example.net/v1',
      model: 'model-a',
      apiKey: existingPlaceholder
    })

    const summary = await service.clearCredential('2026-08-24T12:00:00.000Z')

    expect(summary).toMatchObject({
      name: 'Provider',
      baseUrl: 'https://example.net/v1',
      model: 'model-a',
      hasCredential: false,
      updatedAt: '2026-08-24T12:00:00.000Z'
    })
    expect((await service.getExecutionProfile()).apiKey).toBeNull()
    repository.close()
  })

  it('never reuses a stored credential for a changed protocol or endpoint', async () => {
    const repository = new ResearchRepository(new Database(':memory:'))
    const service = new ProviderService(repository, new FakeSecretCipher())
    await service.save({
      name: 'Provider',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.example.net/v1',
      model: 'model-a',
      apiKey: existingPlaceholder
    })

    await expect(
      service.save({
        name: 'Changed host',
        protocol: 'openai-compatible',
        baseUrl: 'https://other.example.net/v1',
        model: 'model-a'
      })
    ).rejects.toThrow('replacement credential')
    await expect(service.getExecutionProfile()).resolves.toMatchObject({
      baseUrl: 'https://api.example.net/v1',
      apiKey: existingPlaceholder
    })
    repository.close()
  })

  it('rejects insecure remote URLs and plaintext fallback when encryption is unavailable', async () => {
    const repository = new ResearchRepository(new Database(':memory:'))
    const service = new ProviderService(repository, new FakeSecretCipher(false))

    await expect(
      service.save({
        name: 'Unsafe',
        protocol: 'openai-compatible',
        baseUrl: 'http://example.net/v1',
        model: 'model',
        apiKey: placeholderCredential
      })
    ).rejects.toThrow('HTTPS')
    await expect(
      service.save({
        name: 'No encryption',
        protocol: 'openai-compatible',
        baseUrl: 'https://example.net/v1',
        model: 'model',
        apiKey: placeholderCredential
      })
    ).rejects.toThrow('OS-backed credential encryption is unavailable')
    expect(service.getSummary()).toBeNull()
    repository.close()
  })

  it('lets a clear that follows a pending keyed save win', async () => {
    const database = new Database(':memory:')
    const repository = new ResearchRepository(database)
    const cipher = new FakeSecretCipher()
    const service = new ProviderService(repository, cipher)
    await service.save({ ...provider, apiKey: existingPlaceholder })
    const encryption = cipher.hold(replacementPlaceholder)

    const saving = service.save({ ...provider, apiKey: replacementPlaceholder })
    const clearing = service.clearCredential('2026-11-05T12:00:00.000Z')
    await flush()
    encryption.open()
    await saving

    expect(await clearing).toMatchObject({ hasCredential: false })
    expect(storedCiphertext(database)).toBeNull()
    expect(service.getSummary()?.hasCredential).toBe(false)
    repository.close()
  })

  it('stores the key from the later of two overlapping saves', async () => {
    const database = new Database(':memory:')
    const repository = new ResearchRepository(database)
    const cipher = new FakeSecretCipher()
    const service = new ProviderService(repository, cipher)
    const firstEncryption = cipher.hold(existingPlaceholder)

    const first = service.save({ ...provider, apiKey: existingPlaceholder })
    const second = service.save({ ...provider, model: 'model-b', apiKey: replacementPlaceholder })
    await Promise.race([second, flush()])
    firstEncryption.open()
    await Promise.all([first, second])

    expect(storedCiphertext(database)).toBe(`encrypted:${replacementPlaceholder}`)
    await expect(service.getExecutionProfile()).resolves.toMatchObject({
      model: 'model-b',
      apiKey: replacementPlaceholder
    })
    repository.close()
  })

  it('keeps later credential writes running after a rejected save', async () => {
    const repository = new ResearchRepository(new Database(':memory:'))
    const service = new ProviderService(repository, new FakeSecretCipher())
    await service.save({ ...provider, apiKey: existingPlaceholder })

    await expect(
      service.save({ ...provider, baseUrl: 'https://other.example.net/v1' })
    ).rejects.toThrow('replacement credential')

    expect((await service.clearCredential()).hasCredential).toBe(false)
    repository.close()
  })

  it('re-encrypts rotated-key ciphertext on an execution read without a user edit', async () => {
    const database = new Database(':memory:')
    const repository = new ResearchRepository(database)
    const service = new ProviderService(repository, new FakeSecretCipher())
    seedLegacyCredential(repository, '2026-08-15T12:00:00.000Z')

    await expect(service.getExecutionProfile()).resolves.toMatchObject({
      apiKey: existingPlaceholder,
      updatedAt: '2026-08-15T12:00:00.000Z'
    })

    expect(storedCiphertext(database)).toBe(`encrypted:${existingPlaceholder}`)
    expect(service.getSummary()?.updatedAt).toBe('2026-08-15T12:00:00.000Z')
    repository.close()
  })

  it('lets a clear queued after a re-encryption still win', async () => {
    const database = new Database(':memory:')
    const repository = new ResearchRepository(database)
    const cipher = new FakeSecretCipher()
    const service = new ProviderService(repository, cipher)
    seedLegacyCredential(repository, '2026-08-15T12:00:00.000Z')
    const reEncryption = cipher.hold(existingPlaceholder)

    const reading = service.getExecutionProfile()
    await flush()
    const clearing = service.clearCredential('2026-11-05T12:00:00.000Z')
    reEncryption.open()

    expect((await reading).apiKey).toBe(existingPlaceholder)
    expect((await clearing).hasCredential).toBe(false)
    expect(storedCiphertext(database)).toBeNull()
    repository.close()
  })

  it('never lets a re-encryption overwrite a clear that reached the row first', async () => {
    const database = new Database(':memory:')
    const repository = new ResearchRepository(database)
    const service = new ProviderService(repository, new FakeSecretCipher())
    seedLegacyCredential(repository, '2026-08-15T12:00:00.000Z')

    const reading = service.getExecutionProfile()
    const clearing = service.clearCredential('2026-11-05T12:00:00.000Z')
    await clearing

    expect((await reading).apiKey).toBe(existingPlaceholder)
    expect(storedCiphertext(database)).toBeNull()
    repository.close()
  })

  it('never lets a re-encryption overwrite a new key that reached the row first', async () => {
    const database = new Database(':memory:')
    const repository = new ResearchRepository(database)
    const service = new ProviderService(repository, new FakeSecretCipher())
    seedLegacyCredential(repository, '2026-08-15T12:00:00.000Z')

    const reading = service.getExecutionProfile()
    await service.save({ ...provider, apiKey: replacementPlaceholder })

    expect((await reading).apiKey).toBe(existingPlaceholder)
    expect(storedCiphertext(database)).toBe(`encrypted:${replacementPlaceholder}`)
    repository.close()
  })

  it('returns the key and keeps the old ciphertext when re-encryption fails', async () => {
    const database = new Database(':memory:')
    const repository = new ResearchRepository(database)
    const cipher = new FakeSecretCipher()
    const service = new ProviderService(repository, cipher)
    seedLegacyCredential(repository, '2026-08-15T12:00:00.000Z')
    cipher.failEncrypt = true

    await expect(service.getExecutionProfile()).resolves.toMatchObject({
      apiKey: existingPlaceholder
    })

    expect(storedCiphertext(database)).toBe(`legacy:${existingPlaceholder}`)
    repository.close()
  })
})

/** M5_CONTRACT.md, section 8 (SW10): the key is stored, but the system does not give it back. */
describe('a stored key that cannot be read', () => {
  const setup = () => {
    const database = new Database(':memory:')
    const repository = new ResearchRepository(database)
    const cipher = new FakeSecretCipher()
    const decrypt = vi
      .spyOn(cipher, 'decrypt')
      .mockRejectedValue(new Error('errSecAuthFailed in /private/keychain'))
    const service = new ProviderService(repository, cipher)
    seedLegacyCredential(repository, '2026-08-15T12:00:00.000Z')
    const row = () => database.prepare('SELECT * FROM model_provider').get()
    return { repository, service, decrypt, row }
  }
  const failure = async (run: Promise<unknown>): Promise<unknown> => {
    try {
      await run
    } catch (error) {
      return error
    }
    throw new Error('Expected a failure')
  }
  const expectUnreadable = (error: unknown) => {
    expect(error).toBeInstanceOf(ProviderKeyUnreadableError)
    expect((error as Error).message).toBe('The stored provider key could not be read')
    expect(inspect(error, { showHidden: true, depth: null })).not.toMatch(/errSec|keychain/u)
  }

  it('says so without the first error, and keeps the row', async () => {
    const { service, row } = setup()
    const before = row()
    expectUnreadable(await failure(service.getExecutionProfile()))
    expect(row()).toEqual(before)
    expect(service.getSummary()?.hasCredential).toBe(true)
  })

  it('ends an analysis and a search plan before any request', async () => {
    const { repository, service, row } = setup()
    const before = row()
    const item = {
      ...({ id: 'arxiv:2612.00001', source: 'arxiv', kind: 'paper' } as const),
      ...{ externalId: '2612.00001', title: 'Pruning', summary: 'A method.', language: null },
      ...{ url: 'https://arxiv.org/abs/2612.00001', stars: null, metrics: {}, authors: [] },
      ...{ publishedAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:00:00.000Z' },
      ...{ categories: ['cs.LG'], topics: [] }
    }
    repository.upsertRankedItems([{ item, score: 1, excluded: false, reasons: [] }], '2026')
    const [analyze, planWithModel] = [vi.fn(), vi.fn()]
    const analysis = new AnalysisService(repository, service, analyze)
    expectUnreadable(await failure(analysis.analyzeItem(item.id)))
    expect(repository.getLatestAnalysis(item.id)).toBeNull()
    const planner = new DiscoverPlannerService({
      getModelProfile: (wanted) => service.getExecutionProfile(wanted),
      planWithModel,
      planWithLocalAgent: vi.fn()
    })
    const request = { intent: 'Pruning', sources: ['arxiv'], runner: 'model-provider' } as const
    expectUnreadable(await failure(planner.plan({ ...request, sources: ['arxiv'] })))
    expect(analyze).not.toHaveBeenCalled()
    expect(planWithModel).not.toHaveBeenCalled()
    expect(row()).toEqual(before)
  })

  it('is not needed where another key was entered or the key is removed', async () => {
    const { service, decrypt } = setup()
    const candidate = { ...provider, apiKey: replacementPlaceholder }
    expect((await service.save({ ...provider, name: 'Renamed' })).hasCredential).toBe(true)
    expect((await service.save(candidate)).hasCredential).toBe(true)
    expect((await service.clearCredential()).hasCredential).toBe(false)
    expect(decrypt).not.toHaveBeenCalled()
    expect((await service.getExecutionProfile()).apiKey).toBeNull()
  })
})
