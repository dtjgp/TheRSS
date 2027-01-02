import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { hasMessage, isKeyUnreadable } from './callErrors'

/**
 * A page gets only the text of an error, so the page and the main process must have the same one.
 * The page must not import the core. This test loads its class by path, only to compare them.
 */
async function realMessage(): Promise<string> {
  const path = join(process.cwd(), 'src/core/models/providerService.ts')
  const { ProviderKeyUnreadableError } = (await import(pathToFileURL(path).href)) as {
    ProviderKeyUnreadableError: new () => Error
  }
  return new ProviderKeyUnreadableError().message
}
/** What Electron makes of an error of the main process. */
const overTheBridge = (name: string, message: string) =>
  new Error(`Error invoking remote method 'analysis:analyze-item': ${name}: ${message}`)

describe('the errors of the main process in the page', () => {
  it('knows the real error of a refused key, also as it comes over the bridge', async () => {
    const message = await realMessage()
    expect(message).not.toBe('')
    expect(isKeyUnreadable(new Error(message))).toBe(true)
    expect(isKeyUnreadable(overTheBridge('ProviderKeyUnreadableError', message))).toBe(true)
  })

  it('takes no other error for it', async () => {
    const message = await realMessage()
    expect(isKeyUnreadable(overTheBridge('Error', 'Configure a model provider first'))).toBe(false)
    expect(isKeyUnreadable(new Error(`${message}: more`))).toBe(false)
    expect(isKeyUnreadable(message)).toBe(false)
    expect(hasMessage(null, message)).toBe(false)
  })
})
