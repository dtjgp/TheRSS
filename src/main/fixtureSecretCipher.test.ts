import { expect, it } from 'vitest'
import { FixtureSecretCipher } from './fixtureSecretCipher'

it('gives the key back, and a known ciphertext without it', async () => {
  const cipher = new FixtureSecretCipher()
  const key = 'made-up 密钥'
  expect(await cipher.isAvailable()).toBe(true)
  const stored = await cipher.encrypt(key)
  expect(stored.includes(key)).toBe(false)
  expect(stored.includes(Buffer.from(key).toString('hex'))).toBe(false)
  expect(await cipher.encrypt(key)).toEqual(stored)
  expect(await cipher.decrypt(stored)).toEqual({ value: key, shouldReEncrypt: false })
  await expect(cipher.decrypt(Buffer.from('other'))).rejects.toThrow('Not a ciphertext')
})
