import { describe, expect, it } from 'vitest'
import { isPlainAddress, validateProviderBaseUrl } from './providerUrl'

describe('validateProviderBaseUrl', () => {
  it.each([
    'https://api.deepseek.com',
    'https://example.net/v1',
    'http://127.0.0.1:11434/v1',
    'http://localhost:1234/v1'
  ])('accepts safe provider URL %s', (value) => {
    expect(validateProviderBaseUrl(value)).toBe(value)
  })

  it.each([
    'http://example.net/v1',
    'file:///tmp/provider',
    'data:text/plain,secret',
    'https://user:password@example.net/v1'
  ])('rejects unsafe provider URL %s', (value) => {
    expect(() => validateProviderBaseUrl(value)).toThrow()
  })
})

describe('isPlainAddress', () => {
  it.each([
    'https://api.deepseek.com',
    'https://example.net/v1',
    'https://example.net/@team/v1',
    'http://localhost:1234/v1'
  ])('accepts %s', (value) => {
    expect(isPlainAddress(value)).toBe(true)
  })

  it.each([
    ['a user name', 'https://user@example.net/v1'],
    ['a password', 'https://:password@example.net/v1'],
    ['a query', 'https://example.net/v1?key=value'],
    ['an empty query', 'https://example.net/v1?'],
    ['a fragment', 'https://example.net/v1#part'],
    ['no host', 'example.net/v1']
  ])('refuses an address with %s', (_, value) => {
    expect(isPlainAddress(value)).toBe(false)
  })
})
