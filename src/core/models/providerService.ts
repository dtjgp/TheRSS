import { z } from 'zod'
import { validateProviderBaseUrl } from '../security/providerUrl'
import { isWanted, requireWanted, type StillWanted } from '../stillWanted'
import type { ResearchRepository, StoredModelProvider } from '../storage/researchRepository'
import type { ModelProviderInput, ModelProviderSummary } from '../../shared/models'

/** A decrypted credential; `shouldReEncrypt` means the OS key changed since encryption. */
export interface DecryptedSecret {
  readonly value: string
  readonly shouldReEncrypt: boolean
}

/** OS-backed encryption for provider credentials; Electron exposes it only asynchronously. */
export interface SecretCipher {
  isAvailable(): Promise<boolean>
  encrypt(value: string): Promise<Buffer>
  decrypt(value: Buffer): Promise<DecryptedSecret>
}

export interface ModelExecutionProfile extends ModelProviderSummary {
  readonly apiKey: string | null
}

/** The service refused before it wrote. The texts are those of the old interfaces. */
export class ProviderRefusedError extends Error {
  constructor(
    readonly reason: 'key-required' | 'no-encryption',
    message: string
  ) {
    super(message)
  }
}

/**
 * The key is stored, but the system does not give it back, for example after the user refused the
 * question of the keychain. The text is fixed, because a page gets only the text of an error, and
 * the first error is left out on purpose. The stored key stays, so a later try can succeed.
 */
export class ProviderKeyUnreadableError extends Error {
  constructor() {
    super('The stored provider key could not be read')
    this.name = 'ProviderKeyUnreadableError'
  }
}

const providerInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  protocol: z.enum(['openai-compatible', 'anthropic-compatible']),
  baseUrl: z.string().trim().min(1).max(2_000).transform(validateProviderBaseUrl),
  model: z.string().trim().min(1).max(200),
  apiKey: z.string().trim().max(20_000).optional()
})

const INPUT_FIELDS = ['name', 'baseUrl', 'model', 'apiKey'] as const

/** The fields with a value that `save` does not take. A key that is given must not be empty. */
export function invalidProviderFields(
  input: Pick<ModelProviderInput, (typeof INPUT_FIELDS)[number]>
): readonly (typeof INPUT_FIELDS)[number][] {
  const { shape } = providerInputSchema
  return INPUT_FIELDS.filter((field) => {
    if (field === 'apiKey' && input.apiKey?.trim() === '') return true
    try {
      return !shape[field].safeParse(input[field]).success
    } catch {
      // The check of the address throws.
      return true
    }
  })
}

function toSummary(provider: StoredModelProvider): ModelProviderSummary {
  return {
    id: provider.id,
    name: provider.name,
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    model: provider.model,
    hasCredential: provider.secretCiphertext !== null,
    updatedAt: provider.updatedAt
  }
}

function hasSameCredentialScope(
  existing: StoredModelProvider | null,
  candidate: { readonly protocol: ModelExecutionProfile['protocol']; readonly baseUrl: string }
): boolean {
  return existing?.protocol === candidate.protocol && existing.baseUrl === candidate.baseUrl
}

const providerId = 'default'

export class ProviderService {
  readonly #repository: ResearchRepository
  readonly #cipher: SecretCipher
  /** Credential writes for the single provider run in call order, so the last call wins. */
  #credentialWrites: Promise<unknown> = Promise.resolve()

  constructor(repository: ResearchRepository, cipher: SecretCipher) {
    this.#repository = repository
    this.#cipher = cipher
  }

  /** Until `beforeWrite` was called, it is certain that nothing was stored. */
  async save(
    input: unknown,
    updatedAt = new Date().toISOString(),
    stillWanted?: StillWanted,
    beforeWrite?: () => void
  ): Promise<ModelProviderSummary> {
    const validated = providerInputSchema.parse(input)
    return this.#serializeCredentialWrite(() =>
      this.#save(validated, updatedAt, stillWanted, beforeWrite)
    )
  }

  async #save(
    validated: z.infer<typeof providerInputSchema>,
    updatedAt: string,
    stillWanted: StillWanted | undefined,
    beforeWrite: (() => void) | undefined
  ): Promise<ModelProviderSummary> {
    // It can have waited for an earlier write.
    requireWanted(stillWanted)
    const apiKey = validated.apiKey || undefined
    const existing = this.#repository.getModelProvider()
    if (existing?.secretCiphertext && !apiKey && !hasSameCredentialScope(existing, validated)) {
      throw new ProviderRefusedError(
        'key-required',
        'Enter a replacement credential or clear the protected credential before changing provider protocol or endpoint'
      )
    }
    if (apiKey && !(await this.#cipher.isAvailable())) {
      throw new ProviderRefusedError(
        'no-encryption',
        'OS-backed credential encryption is unavailable'
      )
    }
    const ciphertext = apiKey ? await this.#cipher.encrypt(apiKey) : undefined
    requireWanted(stillWanted)

    beforeWrite?.()
    const provider = this.#repository.saveModelProvider(
      {
        id: providerId,
        name: validated.name,
        protocol: validated.protocol,
        baseUrl: validated.baseUrl,
        model: validated.model,
        updatedAt
      },
      ciphertext
    )
    return toSummary(provider)
  }

  getSummary(): ModelProviderSummary | null {
    const provider = this.#repository.getModelProvider()
    return provider ? toSummary(provider) : null
  }

  clearCredential(
    updatedAt = new Date().toISOString(),
    stillWanted?: StillWanted,
    beforeWrite?: () => void
  ): Promise<ModelProviderSummary> {
    return this.#serializeCredentialWrite(() => {
      requireWanted(stillWanted)
      beforeWrite?.()
      return toSummary(this.#repository.clearModelProviderCredential(providerId, updatedAt))
    })
  }

  async getExecutionProfile(stillWanted?: StillWanted): Promise<ModelExecutionProfile> {
    const provider = this.#repository.getModelProvider()
    if (!provider) throw new Error('Configure a model provider first')

    return {
      ...toSummary(provider),
      apiKey: provider.secretCiphertext
        ? await this.#readCredential(provider.secretCiphertext, stillWanted)
        : null
    }
  }

  async #readCredential(ciphertext: Buffer, stillWanted: StillWanted | undefined): Promise<string> {
    const { value, shouldReEncrypt } = await this.#decrypt(ciphertext)
    if (shouldReEncrypt && isWanted(stillWanted))
      await this.#reEncrypt(ciphertext, value, stillWanted)
    return value
  }

  async #decrypt(ciphertext: Buffer): Promise<DecryptedSecret> {
    try {
      return await this.#cipher.decrypt(ciphertext)
    } catch {
      throw new ProviderKeyUnreadableError()
    }
  }

  /**
   * Moves the credential to the current OS key. The swap fails closed when a clear or a new key
   * reached the row first. On failure the old ciphertext stays valid and the next read retries.
   */
  async #reEncrypt(
    previous: Buffer,
    value: string,
    stillWanted: StillWanted | undefined
  ): Promise<void> {
    try {
      await this.#serializeCredentialWrite(async () => {
        const replacement = await this.#cipher.encrypt(value)
        requireWanted(stillWanted)
        this.#repository.replaceModelProviderCredential(providerId, previous, replacement)
      })
    } catch {
      // Silent by design: no log may carry the credential, and the read must still succeed.
    }
  }

  #serializeCredentialWrite<T>(operation: () => T | Promise<T>): Promise<T> {
    const write = this.#credentialWrites.then(() => operation())
    this.#credentialWrites = write.catch(() => undefined)
    return write
  }
}
