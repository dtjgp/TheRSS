import type { DecryptedSecret, SecretCipher } from '../core/models/providerService'

const PREFIX = 'therss-fixture-cipher:'
const change = (bytes: Buffer): Buffer => Buffer.from(bytes.map((byte) => byte ^ 0x5a))

/**
 * For desktop tests of the unified interface, which must not touch the keychain. It protects
 * nothing: its output is always the same for one key, so that a test knows what to search for.
 */
export class FixtureSecretCipher implements SecretCipher {
  async isAvailable(): Promise<boolean> {
    return true
  }

  async encrypt(value: string): Promise<Buffer> {
    return Buffer.from(PREFIX + change(Buffer.from(value, 'utf8')).toString('hex'))
  }

  async decrypt(value: Buffer): Promise<DecryptedSecret> {
    const text = value.toString('utf8')
    if (!text.startsWith(PREFIX)) throw new Error('Not a ciphertext of a desktop test')
    const bytes = change(Buffer.from(text.slice(PREFIX.length), 'hex'))
    return { value: bytes.toString('utf8'), shouldReEncrypt: false }
  }
}
