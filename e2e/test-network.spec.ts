import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { env } from 'node:process'
import { expect, test } from '@playwright/test'
import { isolatedEnvironment, launchDesktop, withTemporaryDirectory } from './support/unifiedApp'

/** The desktop tests have no network, whatever the shell that starts them has set (R1-a). */

/** A server of this computer that counts what reaches it. */
async function withServer<T>(run: (address: string, hits: string[]) => Promise<T>): Promise<T> {
  const hits: string[] = []
  const server = createServer((request, response) => {
    hits.push(request.url ?? '')
    response.end('reached')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  try {
    return await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits)
  } finally {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  }
}

test('启动器不把开发服务器的地址传给应用', () => {
  expect(Object.keys(env)).not.toContain('ELECTRON_RENDERER_URL')
})

test('测试启动带有开发服务器地址时，在窗口和数据库之前退出', async () => {
  await withServer(async (address, hits) => {
    await withTemporaryDirectory(async (directory) => {
      const profile = join(directory, 'profile')
      const executable = createRequire(import.meta.url)('electron') as unknown as string
      const child = spawn(executable, [`--user-data-dir=${profile}`, '.'], {
        env: isolatedEnvironment(undefined, {
          ELECTRON_RENDERER_URL: `${address}/private?key=secret`
        }),
        stdio: ['ignore', 'ignore', 'pipe']
      })
      let errors = ''
      child.stderr.setEncoding('utf8').on('data', (text: string) => (errors += text))
      expect(await new Promise((done) => child.once('close', done))).toBe(1)
      expect(errors).toContain(
        'The desktop tests load only the built pages and not those of 127.0.0.1\n'
      )
      expect(errors).not.toMatch(/private|secret/u)
      await expect(access(join(profile, 'therss.sqlite'))).rejects.toThrow('ENOENT')
    })
    expect(hits).toEqual([])
  })
})

test('测试的会话允许本机 file 协议，拒绝网络请求', async () => {
  await withServer(async (address, hits) => {
    await withTemporaryDirectory(async (directory) => {
      const application = await launchDesktop(join(directory, 'profile'), 'unified')
      try {
        const page = await application.firstWindow()
        await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
        const ends = await application.evaluate(async ({ BrowserWindow, session }, url) => {
          const window = new BrowserWindow({ show: false })
          const end = (operation: () => Promise<unknown>) =>
            (async () => operation())().then(
              () => 'reached',
              (error: Error) => error.message
            )
          const all = [
            await end(() => session.defaultSession.fetch(`${url}/session`)),
            await end(() => window.loadURL(`${url}/page`))
          ]
          window.destroy()
          return all
        }, address)
        // The functions of the main process are refused before the session, the pages by it.
        expect(ends[0]).toBe('The desktop tests have no stand-in for a request to 127.0.0.1')
        expect(ends[1]).toContain('ERR_BLOCKED_BY_CLIENT')
        // Images in the style sheets are part of the application and still load.
        const width = await page.evaluate(async () => {
          const image = new Image()
          image.src =
            "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='7' height='7'/%3E"
          await image.decode()
          return image.width
        })
        expect(width).toBe(7)
      } finally {
        await application.close()
      }
    })
    expect(hits).toEqual([])
    // The server itself works.
    expect(await (await fetch(address)).text()).toBe('reached')
    expect(hits).toEqual(['/'])
  })
})
