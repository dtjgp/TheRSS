import { randomBytes } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { env } from 'node:process'
import { inflateRawSync } from 'node:zlib'
import { test, type ElectronApplication, type Page } from '@playwright/test'

/**
 * For tests with a key: how it is made, typed and searched for. The keys are synthetic and new for
 * every use. Nothing here gives a key to a function of Playwright that writes it into a report, and
 * a search answers only with the places. Contract: M4_CONTRACT.md, section 9, K8.
 */

/** Playwright writes its own copies of a page when a test fails. These tests make none. */
export function protectKeys(): void {
  test.use({ trace: 'off', screenshot: 'off', video: 'off' })
  // When a window closes after an error, Playwright can write the text of its page beside the error,
  // with the value of every field and of the password box. Only this variable switches that off.
  const name = 'PLAYWRIGHT_NO_COPY_PROMPT'
  const before = env[name]
  test.beforeEach(() => {
    env[name] = '1'
  })
  test.afterAll(() => {
    if (before === undefined) delete env[name]
    else env[name] = before
  })
}

/** Letters and digits only, so that no format has another spelling of it. */
export const newKey = (length: number): string =>
  randomBytes(length).toString('hex').slice(0, length)

/** What the stand-in for the keychain makes of a key. See `src/main/fixtureSecretCipher.ts`. */
export function cipherOf(key: string): string {
  const bytes = Buffer.from(key, 'utf8').map((byte) => byte ^ 0x5a)
  return `therss-fixture-cipher:${Buffer.from(bytes).toString('hex')}`
}

export const hasSecret = (content: Buffer | string, secret: string): boolean => {
  const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : content
  return (['utf8', 'utf16le'] as const).some((encoding) =>
    bytes.includes(Buffer.from(secret, encoding))
  )
}

/** Null for a file that is gone since the list was made. Every other failure stays one. */
async function readListed(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** The files below a folder with this text. A running application can remove some meanwhile. */
export async function filesWith(folder: string, secret: string): Promise<readonly string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  const found: string[] = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    const content = await readListed(path)
    if (content && hasSecret(content, secret)) found.push(relative(folder, path))
  }
  return found.sort()
}

/** Every file of a ZIP archive, unpacked. */
export function unzip(archive: Buffer): ReadonlyMap<string, Buffer> {
  const files = new Map<string, Buffer>()
  const end = archive.lastIndexOf(Buffer.from('PK\u0005\u0006', 'latin1'))
  let at = archive.readUInt32LE(end + 16)
  for (let left = archive.readUInt16LE(end + 10); left > 0; left--) {
    const [method, size] = [archive.readUInt16LE(at + 10), archive.readUInt32LE(at + 20)]
    const [name, extra, comment] = [28, 30, 32].map((offset) => archive.readUInt16LE(at + offset))
    const local = archive.readUInt32LE(at + 42)
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28)
    const data = archive.subarray(start, start + size)
    const path = archive.toString('utf8', at + 46, at + 46 + name!)
    files.set(path, method === 0 ? data : inflateRawSync(data))
    at += 46 + name! + extra! + comment!
  }
  return files
}

/** The parts of an HTML report of Playwright: the page, and the archive that it has inside. */
export function partsOfReport(html: string): ReadonlyMap<string, Buffer> {
  const [, archive] = /data:application\/zip;base64,([A-Za-z0-9+/=]+)/u.exec(html) ?? []
  if (!archive) throw new Error('The report has no archive')
  return new Map([['index.html', Buffer.from(html)], ...unzip(Buffer.from(archive, 'base64'))])
}

/** Types a key as a person does, but not with `fill`, which has its text in the report. */
export async function typeKey(page: Page, key: string): Promise<void> {
  await page.evaluate((text) => {
    const box = document.querySelector<HTMLInputElement>('input[type="password"]')
    if (!box) throw new Error('There is no box for the key')
    box.focus()
    box.select()
    document.execCommand('insertText', false, text)
  }, key)
}

/** The same for another field of the form. */
export async function typeInto(page: Page, label: string, text: string): Promise<void> {
  const id = await page.getByText(label, { exact: true }).getAttribute('for')
  await page.evaluate(
    ([field, value]) => {
      const box = document.getElementById(field!) as HTMLInputElement
      box.focus()
      box.select()
      document.execCommand('insertText', false, value!)
    },
    [id, text]
  )
}

export const isBoxEmpty = (page: Page): Promise<boolean> =>
  page.evaluate(
    () => document.querySelector<HTMLInputElement>('input[type="password"]')!.value === ''
  )

/** The markup, the values of the fields and the accessibility tree of the system. */
export async function placesInPage(page: Page, secret: string): Promise<readonly string[]> {
  const parts = await page.evaluate((text) => {
    const boxes = [...document.querySelectorAll<HTMLInputElement>('input, textarea')]
    return {
      markup: document.documentElement.outerHTML.includes(text),
      values: boxes.some(({ type, value }) => type !== 'password' && value.includes(text)),
      address: location.href.includes(text),
      storage: JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes(text)
    }
  }, secret)
  const session = await page.context().newCDPSession(page)
  const tree = JSON.stringify(await session.send('Accessibility.getFullAXTree'))
  await session.detach()
  return Object.entries({ ...parts, tree: tree.includes(secret) })
    .filter(([, isFound]) => isFound)
    .map(([place]) => place)
}

/** Everything that the application writes for a developer: its two streams and its console. */
export function recordOutput(application: ElectronApplication, page: Page): () => string {
  const parts: string[] = []
  const child = application.process()
  for (const stream of [child.stdout, child.stderr])
    stream?.on('data', (data: Buffer) => parts.push(data.toString()))
  page.on('console', (message) => parts.push(message.text()))
  page.on('pageerror', (error) => parts.push(`${error.message}\n${error.stack}`))
  return () => parts.join('\n')
}
