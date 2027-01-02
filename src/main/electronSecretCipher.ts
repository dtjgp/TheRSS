import { safeStorage } from 'electron'
import type { DecryptedSecret, SecretCipher } from '../core/models/providerService'

/** Electron 45 deprecates the synchronous safeStorage calls; the async calls also decrypt their ciphertext. */
export class ElectronSecretCipher implements SecretCipher {
  isAvailable(): Promise<boolean> {
    return safeStorage.isAsyncEncryptionAvailable()
  }

  encrypt(value: string): Promise<Buffer> {
    return safeStorage.encryptStringAsync(value)
  }

  async decrypt(value: Buffer): Promise<DecryptedSecret> {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(value)
    return { value: result, shouldReEncrypt }
  }
}
