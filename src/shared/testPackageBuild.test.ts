import { execFileSync, spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { finished } from 'node:stream/promises'
import { deflateSync } from 'node:zlib'
import { createPackage } from '@electron/asar'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decodePng, icnsEntry, iconRecord, packageVersions } from '../../scripts/check-package.mjs'
import { installLocalBeta } from '../../scripts/local-beta-installer.mjs'
import { DEFAULT_PACKAGE, packageIdentity } from '../../scripts/package-identity.mjs'
import { testPackageConfig } from '../../scripts/package-test.mjs'

vi.mock('../main/macSystem', async (original) =>
  (await import('../main/macSystem.testSupport')).macSystemOr(original)
)

const root = join(import.meta.dirname, '../..')
const DEFAULT = 'dev.dtjgp.therss'

describe('P1 the identity of the test package', () => {
  it('changes only the values of the contract', () => {
    expect(testPackageConfig).toEqual({
      appId: 'dev.dtjgp.therss.unified-test',
      productName: 'TheRSS Test',
      directories: { output: 'release/unified-test' },
      extraMetadata: { name: 'therss-unified-test', therssPackage: 'unified-test' }
    })
  })

  it('leaves the default package and the repository without a mark', async () => {
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    expect(manifest).not.toHaveProperty('therssPackage')
    expect(manifest).not.toHaveProperty('productName')
    expect(manifest.name).toBe('therss')
    expect(manifest.build).toMatchObject({
      ...{ appId: 'dev.dtjgp.therss', productName: 'TheRSS' },
      directories: { output: 'release' }
    })
    expect(manifest.build).not.toHaveProperty('extraMetadata')
    expect(manifest.scripts['package:mac']).toBe('npm run build && electron-builder --mac dir')
  })
})

describe('P2 the pictures of a package', () => {
  const chunk = (type: string, content: Buffer) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(content.length)
    return Buffer.concat([length, Buffer.from(type), content, Buffer.alloc(4)])
  }
  const png = (rows: number[][], format = '0806000000') => {
    const header = Buffer.from(
      `${'00000002'}${rows.length.toString(16).padStart(8, '0')}${format}`,
      'hex'
    )
    return Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(Buffer.from(rows.flat()))),
      chunk('IEND', Buffer.alloc(0))
    ])
  }

  it('decodes each filter of a PNG', () => {
    const row = [10, 20, 30, 40, 50, 60, 70, 80]
    const picture = decodePng(
      png([
        [0, ...row],
        [1, 10, 20, 30, 40, 40, 40, 40, 40],
        [2, 0, 0, 0, 0, 0, 0, 0, 0],
        [3, 5, 10, 15, 20, 20, 20, 20, 20],
        [4, 0, 0, 0, 0, 0, 0, 0, 0]
      ])
    )
    expect(picture).toMatchObject({ width: 2, height: 5 })
    expect([...picture.pixels]).toEqual([...row, ...row, ...row, ...row, ...row])
    expect(() => decodePng(png([[0]], '0802000000'))).toThrow('RGBA')
    expect(() => decodePng(png([[5, ...row]]))).toThrow('filter')
    expect(() => decodePng(Buffer.from('other file'))).toThrow('PNG')
  })

  it('compares the record of the export with both files', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'therss-icon-record-'))
    try {
      const { found, recorded } = iconRecord(root)
      expect(found).toEqual(recorded)
      const record = 'docs/brand/icon-v7/export.json'
      const files = ['build/icon.png', 'assets/brand/therss-icon-r.svg']
      for (const file of [record, ...files]) await cp(join(root, file), join(folder, file))
      for (const file of files) {
        await writeFile(join(folder, file), 'other')
        const changed = iconRecord(folder)
        expect(changed.found).not.toEqual(changed.recorded)
        await cp(join(root, file), join(folder, file))
      }
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })

  it('finds one entry of an ICNS file', () => {
    const entry = (type: string, content: string) => {
      const head = Buffer.from(`${type}0000${content}`)
      head.writeUInt32BE(head.length, 4)
      return head
    }
    const icns = entry(
      'icns',
      String(Buffer.concat([entry('ic09', 'small'), entry('ic10', 'big')]))
    )
    expect(String(icnsEntry(icns, 'ic10'))).toBe('big')
    expect(() => icnsEntry(icns, 'ic11')).toThrow('ic11')
    expect(() => icnsEntry(Buffer.from('other'), 'ic10')).toThrow('ICNS')
  })
})

describe('the identity of a package', () => {
  let folder: string
  let sourceApp: string
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'therss-test-package-'))
    sourceApp = join(folder, 'TheRSS.app')
  })
  afterEach(() => rm(folder, { recursive: true, force: true }))

  async function makeApplication(manifest: object | null, identifier: string | null) {
    const files = join(folder, 'files')
    await mkdir(files)
    if (manifest) await writeFile(join(files, 'package.json'), JSON.stringify(manifest))
    else await writeFile(join(files, 'other'), '')
    await mkdir(join(sourceApp, 'Contents/Resources'), { recursive: true })
    await createPackage(files, join(sourceApp, 'Contents/Resources/app.asar'))
    if (identifier !== null)
      await writeFile(
        join(sourceApp, 'Contents/Info.plist'),
        `<plist><dict><key>CFBundleIdentifier</key><string>${identifier}</string></dict></plist>`
      )
  }

  it('P1 tells an absent field from one that is null', async () => {
    await makeApplication({ name: 'therss' }, DEFAULT)
    expect(packageIdentity(sourceApp)).toEqual(DEFAULT_PACKAGE)
    await rm(join(folder, 'files'), { recursive: true })
    sourceApp = join(folder, 'Other.app')
    await makeApplication({ name: 'therss', productName: null, therssPackage: null }, DEFAULT)
    expect(packageIdentity(sourceApp)).toEqual({
      ...DEFAULT_PACKAGE,
      ...{ productName: [null], mark: [null] }
    })
  })

  it('P1 reads the version in the archive and both versions that macOS shows', async () => {
    await makeApplication({ name: 'therss', version: '0.5.0' }, DEFAULT)
    const information = { CFBundleShortVersionString: '0.6.0', CFBundleVersion: '0.6.1' }
    expect(packageVersions(sourceApp, information)).toEqual(['0.5.0', '0.6.0', '0.6.1'])
    expect(packageVersions(sourceApp, {})).toEqual(['0.5.0', null, null])
  })

  it.each<[string, object | null, string | null]>([
    ['its mark', { name: 'therss', therssPackage: 'unified-test' }, DEFAULT],
    ['an unknown mark', { name: 'therss', therssPackage: null }, DEFAULT],
    ['its identifier', { name: 'therss' }, 'dev.dtjgp.therss.unified-test'],
    ['its name', { name: 'therss-unified-test' }, DEFAULT],
    ['another name of the application', { name: 'therss', productName: 'Other' }, DEFAULT],
    ['an identifier that cannot be read', { name: 'therss' }, null],
    ['a manifest that cannot be read', null, DEFAULT]
  ])('stops the installation by %s, also with --force', async (_name, manifest, identifier) => {
    await makeApplication(manifest, identifier)
    const before = await readdir(folder)
    await expect(
      installLocalBeta({
        applicationsDirectory: join(folder, 'Applications'),
        applicationVersion: '0.5.0',
        databasePath: join(folder, 'support/therss.sqlite'),
        force: true,
        isAppRunning: () => false,
        ...{ processId: 1, sourceApp, timestamp: 'now' }
      })
    ).rejects.toThrow('test package')
    expect(await readdir(folder)).toEqual(before)
  })
})

describe('P4 no old interface in a package', () => {
  let folder: string
  beforeEach(async () => (folder = await mkdtemp(join(tmpdir(), 'therss-old-interfaces-'))))
  afterEach(() => rm(folder, { recursive: true, force: true }))

  async function makeApplication(name: string, pages: string[]) {
    const [files, application] = [join(folder, `${name} files`), join(folder, `${name}.app`)]
    for (const name of ['main', 'preload', 'mcp', 'native-fsat', 'renderer'])
      await mkdir(join(files, 'out', name), { recursive: true })
    await mkdir(join(application, 'Contents/Resources'), { recursive: true })
    await writeFile(join(files, 'package.json'), '{}')
    for (const file of ['main/index.js', 'preload/index.cjs', 'mcp/stdio.js'])
      await writeFile(join(files, 'out', file), '')
    for (const file of ['therss-fsat.node', 'manifest.json'])
      await writeFile(join(files, 'out/native-fsat', file), '')
    for (const page of pages) await writeFile(join(files, 'out/renderer', page), '<script>')
    await finished(await createPackage(files, join(application, 'Contents/Resources/app.asar')))
    return application
  }
  const run = (...options: string[]) => {
    const command = [join(root, 'scripts/check-package.mjs'), ...options]
    const { status, stdout } = spawnSync(process.execPath, command, { encoding: 'utf8' })
    return { status, stdout }
  }

  it('runs alone for the applications that are named', async () => {
    const right = await makeApplication('Right', ['unified.html'])
    const wrong = await makeApplication('Wrong', ['unified.html', 'classic.html'])
    expect(run('--old-interfaces', right)).toEqual({
      status: 0,
      stdout: `${right}\n  P4 passed\n`
    })
    const { status, stdout } = run('--old-interfaces', wrong, right)
    expect(status).toBe(1)
    expect(stdout).toContain(`${wrong}\n  P4 FAILED\n`)
    expect(stdout).toContain('out/renderer/classic.html: is another page')
    expect(stdout).toContain(`${right}\n  P4 passed\n`)
  })

  it('fails for an application that is not there, and for an unknown option', () => {
    const right = join(folder, 'None.app')
    expect(run('--old-interfaces', right)).toEqual({
      status: 1,
      stdout: `${right}\n  P4 FAILED: there is no package\n`
    })
    for (const options of [['--old'], ['--old-interfaces', '--all']])
      expect(run(...options)).toEqual({ status: 2, stdout: expect.stringContaining('Usage') })
  })
})

it('P5 and P6 do not run without permission to show windows', () => {
  const run = () =>
    execFileSync(process.execPath, [join(root, 'scripts/smoke-test-package.mjs')], {
      env: { PATH: process.env.PATH },
      stdio: 'pipe'
    })
  expect(run).toThrow(expect.objectContaining({ status: 3 }))
})
