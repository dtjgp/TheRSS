import { cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPackage } from '@electron/asar'
import Database from 'better-sqlite3'
import { afterEach } from 'vitest'

/** Synthetic applications and databases in temporary folders, for the tests of the installer. */
const roots: string[] = []

export async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'therss-installer-test-'))
  roots.push(root)
  return root
}

export async function makeApp(path: string, asarContents: string): Promise<void> {
  const framework = join(path, 'Contents', 'Frameworks', 'Electron Framework.framework')
  await mkdir(join(framework, 'Versions', 'A', 'Resources'), { recursive: true })
  await mkdir(join(path, 'Contents', 'Resources'), { recursive: true })
  await writeFile(join(framework, 'Versions', 'A', 'Resources', 'icudtl.dat'), 'icu')
  await symlink('A', join(framework, 'Versions', 'Current'))
  await symlink('Versions/Current/Resources', join(framework, 'Resources'))
  await writeFile(join(path, 'Contents', 'Resources', 'app.asar'), asarContents)
}

/** An application with the identity of the default package, which the installer looks for. */
export async function makeRelease(path: string, contents: string): Promise<void> {
  await makeApp(path, '')
  const files = await makeRoot()
  await writeFile(join(files, 'package.json'), '{"name":"therss"}')
  await writeFile(join(files, 'contents'), contents)
  await createPackage(files, join(path, 'Contents', 'Resources', 'app.asar'))
  await writeFile(
    join(path, 'Contents', 'Info.plist'),
    '<plist><dict><key>CFBundleIdentifier</key><string>dev.dtjgp.therss</string></dict></plist>'
  )
}

export async function copyFixture(source: string, destination: string): Promise<void> {
  await cp(source, destination, { recursive: true, verbatimSymlinks: true })
}

export function makeDatabase(path: string): void {
  const database = new Database(path)
  try {
    database.exec('CREATE TABLE evidence (id TEXT PRIMARY KEY)')
    database.prepare('INSERT INTO evidence(id) VALUES (?)').run('retained-research-record')
  } finally {
    database.close()
  }
}

export function copyRows(source: string, destination: string): void {
  const database = new Database(source, { readonly: true, fileMustExist: true })
  try {
    database.prepare('VACUUM INTO ?').run(destination)
  } finally {
    database.close()
  }
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})
