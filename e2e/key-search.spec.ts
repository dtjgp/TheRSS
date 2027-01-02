import { chmod, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { withTemporaryDirectory } from './support/unifiedApp'
import { filesWith } from './support/unifiedKeys'

/** The search for a key in the files of a running application. No window is opened. */

const TEXT = 'synthetic-text'
const withFiles = (run: (folder: string) => Promise<void>) =>
  withTemporaryDirectory(async (folder) => {
    for (const name of ['a.txt', 'b.txt', 'c.txt']) await writeFile(join(folder, name), TEXT)
    await run(folder)
  })

test('列出之后消失的文件不算，其他文件照常查找', async () => {
  await withFiles(async (folder) => {
    const disk = process.getBuiltinModule('node:fs/promises')
    const { readdir } = disk
    // As the application does it with its own temporary files, between the list and the reading.
    disk.readdir = (async (...given: Parameters<typeof readdir>) => {
      const entries = await readdir(...given)
      await rm(join(folder, 'b.txt'))
      return entries
    }) as typeof readdir
    syncBuiltinESMExports()
    try {
      expect(await filesWith(folder, TEXT)).toEqual(['a.txt', 'c.txt'])
    } finally {
      disk.readdir = readdir
      syncBuiltinESMExports()
    }
  })
})

test('不能读取的文件不能当作没有找到', async () => {
  await withFiles(async (folder) => {
    await chmod(join(folder, 'b.txt'), 0)
    await expect(filesWith(folder, TEXT)).rejects.toMatchObject({ code: 'EACCES' })
  })
})
