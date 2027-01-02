const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export function validateProviderBaseUrl(value: string): string {
  const normalizedValue = value.trim()
  let url: URL

  try {
    url = new URL(normalizedValue)
  } catch {
    throw new Error('Provider base URL must be a valid absolute URL')
  }

  if (url.username || url.password) {
    throw new Error('Provider base URL must not contain credentials')
  }

  const isSecureRemote = url.protocol === 'https:'
  const isLoopbackHttp = url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)
  if (!isSecureRemote && !isLoopbackHttp) {
    throw new Error('Provider base URL must use HTTPS, except for loopback HTTP services')
  }

  return normalizedValue
}

/**
 * Without a user name, a query or a fragment, each of which can hold a secret. The unified
 * interface neither stores nor shows another address; the old interfaces keep the rule above.
 */
export function isPlainAddress(value: string): boolean {
  if (/[?#]/u.test(value) || !URL.canParse(value)) return false
  const { username, password } = new URL(value)
  return username === '' && password === ''
}
