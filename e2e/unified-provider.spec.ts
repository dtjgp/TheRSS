import { spawn } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { env, execPath } from 'node:process'
import Database from 'better-sqlite3'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchDesktop, withTemporaryDirectory } from './support/unifiedApp'
import {
  cipherOf,
  filesWith,
  hasSecret,
  isBoxEmpty,
  newKey,
  partsOfReport,
  placesInPage,
  protectKeys,
  recordOutput,
  typeInto,
  typeKey
} from './support/unifiedKeys'
import { menuCommand } from './support/unifiedMenu'
import { withTrial } from './support/unifiedTrial'

/**
 * Step M4-3: the analysis page of the settings and the limits of the key. The keys are synthetic
 * and new for every test. An assertion has only true, false or the name of a place in it.
 */
protectKeys()

const SERVICE = { name: 'Service', baseUrl: 'https://service.example/v1', model: 'small-model' }

async function withWindow<T>(
  profile: string,
  run: (page: Page, application: ElectronApplication) => Promise<T>
): Promise<T> {
  const application = await launchDesktop(profile, 'unified')
  try {
    const page = await application.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    return await run(page, application)
  } finally {
    await application.close()
  }
}
const inProfile = (run: (profile: string, directory: string) => Promise<void>) =>
  withTemporaryDirectory((directory) => run(join(directory, 'profile'), directory))

const openTab = async (page: Page, name: string) => {
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name, exact: true }).click()
}
const openAnalysis = async (page: Page) => {
  await openTab(page, '分析')
  await expect(page.getByLabel('密钥', { exact: true })).toBeVisible()
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true })
const statuses = (page: Page) => page.locator('.tr-setting-status')
const isOff = async (page: Page, name: string) =>
  (await button(page, name).getAttribute('aria-disabled')) === 'true'
const fillService = async (page: Page, service = SERVICE) => {
  await field(page, '名称').fill(service.name)
  await field(page, '地址').fill(service.baseUrl)
  await field(page, '模型').fill(service.model)
}
/** Presses “保存” and looks at the box in the same moment, before any answer. */
const saveAndLook = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const save = [...document.querySelectorAll('button')].find(
      ({ textContent }) => textContent === '保存'
    )!
    const box = document.querySelector<HTMLInputElement>('input[type="password"]')!
    save.click()
    return box.value === ''
  })
const saveKey = async (page: Page, key: string) => {
  await typeKey(page, key)
  expect(await saveAndLook(page)).toBe(true)
  await expect(statuses(page).getByText('已保存', { exact: true })).toBeVisible()
}

interface StoredService {
  readonly name: string
  readonly base_url: string
  readonly secret_ciphertext: Buffer | null
}
/** What the database has, read by another connection. */
function storedService(profile: string): StoredService | undefined {
  const database = new Database(join(profile, 'therss.sqlite'), { readonly: true })
  try {
    return database
      .prepare('SELECT name, base_url, secret_ciphertext FROM model_provider')
      .get() as StoredService | undefined
  } finally {
    database.close()
  }
}
const isStored = (profile: string, key: string): boolean =>
  storedService(profile)?.secret_ciphertext?.toString('utf8') === cipherOf(key)

/** From now on the main process counts the saves, and can lose the answers after the write. */
const watchSaves = (application: ElectronApplication) =>
  application.evaluate(({ ipcMain }) => {
    const channel = 'unified:save-provider'
    type Handler = (...args: unknown[]) => Promise<unknown>
    const { _invokeHandlers: handlers } = ipcMain as unknown as {
      _invokeHandlers: Map<string, Handler>
    }
    const handler = handlers.get(channel)!
    const saves = { count: 0, isLost: false }
    ;(globalThis as unknown as { therssSaves: typeof saves }).therssSaves = saves
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (...args) => {
      saves.count += 1
      const reply = await handler(...args)
      return saves.isLost ? null : reply
    })
  })
const saves = (application: ElectronApplication): Promise<number> =>
  application.evaluate(
    () => (globalThis as unknown as { therssSaves: { count: number } }).therssSaves.count
  )
const loseAnswers = (application: ElectronApplication, isLost: boolean) =>
  application.evaluate((_electron, value) => {
    const all = globalThis as unknown as { therssSaves: { isLost: boolean } }
    all.therssSaves.isLost = value
  }, isLost)

test('K1 回复只有允许的字段，页面和辅助功能树中没有密钥和假密文', async () => {
  const key = newKey(37)
  await inProfile((profile) =>
    withWindow(profile, async (page) => {
      await openAnalysis(page)
      await fillService(page)
      await typeKey(page, key)
      // The search looks at each of these places.
      expect(await placesInPage(page, SERVICE.name)).toEqual(['markup', 'values', 'tree'])
      // Also while the box has it.
      expect(await placesInPage(page, key)).toEqual([])
      await saveKey(page, key)
      expect(isStored(profile, key)).toBe(true)
      await button(page, '测试连接').click()
      await expect(page.getByText('连接成功')).toBeVisible()
      const replies = await page.evaluate(async (service) => {
        const { therss } = window
        const { unified } = therss!
        const input = { ...service, protocol: 'openai-compatible' as const }
        return [
          await therss!.getModelProvider(),
          await unified!.saveProvider(input),
          await unified!.testProvider(),
          await unified!.getEnvironment(),
          await therss!.getLocalAgentStatuses(),
          await unified!.clearProviderKey()
        ]
      }, SERVICE)
      const names = ['baseUrl', 'hasCredential', 'id', 'model', 'name', 'protocol', 'updatedAt']
      const [read, saved, tested, , , cleared] = replies as unknown as Record<string, object>[]
      expect(Object.keys(read!).sort()).toEqual(names)
      for (const reply of [saved!, cleared!]) {
        expect(Object.keys(reply).sort()).toEqual(['provider', 'status'])
        expect(Object.keys(reply['provider']!).sort()).toEqual(names)
      }
      expect(Object.keys(tested!).sort()).toEqual(['status', 'testedAt'])
      for (const secret of [key, cipherOf(key)]) {
        expect(replies.map((reply) => hasSecret(JSON.stringify(reply), secret))).toEqual(
          replies.map(() => false)
        )
        expect(await placesInPage(page, secret)).toEqual([])
      }
    })
  )
})

test('K2 按下、切换标签和页面、撤销之后输入框都为空，只发送一次', async () => {
  const [first, second] = [newKey(33), newKey(45)]
  await inProfile((profile) =>
    withWindow(profile, async (page, application) => {
      await openAnalysis(page)
      await watchSaves(application)
      await fillService(page)
      await saveKey(page, first)
      expect(await saves(application)).toBe(1)
      const undoes = async () => {
        await page.getByLabel('密钥', { exact: true }).focus()
        await menuCommand(application, '撤销')
        await page.keyboard.press('ControlOrMeta+z')
        expect(await isBoxEmpty(page)).toBe(true)
        expect(await placesInPage(page, first)).toEqual([])
      }
      await undoes()

      await typeKey(page, second)
      expect(await isBoxEmpty(page)).toBe(false)
      await page.getByRole('tab', { name: '外观', exact: true }).click()
      await openAnalysis(page)
      expect(await isBoxEmpty(page)).toBe(true)
      await typeKey(page, second)
      await button(page, '统计').click()
      await openAnalysis(page)
      expect(await isBoxEmpty(page)).toBe(true)
      await undoes()
      expect(await placesInPage(page, second)).toEqual([])
      expect(await saves(application)).toBe(1)
      expect(isStored(profile, first)).toBe(true)
    })
  )
})

test('K3 加密器和存储带着密钥出错时，输出、控制台和页面中都没有它', async () => {
  const [first, second] = [newKey(36), newKey(52)]
  await inProfile((profile) =>
    withWindow(profile, async (page, application) => {
      const output = recordOutput(application, page)
      await openAnalysis(page)
      await fillService(page)
      await application.evaluate((_electron, key) => {
        const { from } = Buffer
        Buffer.from = ((...args: unknown[]) => {
          if (args[0] !== key) return Reflect.apply(from, Buffer, args) as Buffer
          Buffer.from = from
          throw new Error(`The cipher refused ${key}`, { cause: key })
        }) as typeof Buffer.from
      }, first)
      await typeKey(page, first)
      expect(await saveAndLook(page)).toBe(true)
      await expect(page.getByText('没有保存，请重试。')).toBeVisible()
      await expect(page.getByText('刚才输入的密钥没有保存，请重新输入。')).toBeVisible()
      expect(storedService(profile)).toBeUndefined()

      await application.evaluate(({ app }, key) => {
        const { createRequire } = process.getBuiltinModule('node:module')
        const Sqlite = createRequire(`${app.getAppPath()}/package.json`)(
          'better-sqlite3'
        ) as typeof Database
        const memory = new Sqlite(':memory:')
        const statement = Object.getPrototypeOf(memory.prepare('SELECT 1')) as Database.Statement
        memory.close()
        const { run } = statement
        statement.run = function (this: Database.Statement, ...args: unknown[]) {
          if (!this.source.includes('model_provider'))
            return Reflect.apply(run, this, args) as never
          statement.run = run
          throw new Error(`The storage refused ${key}`)
        }
      }, second)
      await typeKey(page, second)
      expect(await saveAndLook(page)).toBe(true)
      await expect(page.getByText('不能确认密钥是否已更换。', { exact: false })).toBeVisible()
      expect(storedService(profile)).toBeUndefined()

      // The recorder hears both processes, so a silence is one.
      await application.evaluate(() => console.error('main process marker'))
      await page.evaluate(() => console.error('page marker'))
      await expect.poll(() => output().includes('main process marker')).toBe(true)
      await expect.poll(() => output().includes('page marker')).toBe(true)
      expect([first, second].map((key) => hasSecret(output(), key))).toEqual([false, false])
      expect([await placesInPage(page, first), await placesInPage(page, second)]).toEqual([[], []])
    })
  )
})

test('K5 数据库中有假密文，任何文件中都没有明文', async () => {
  const [saved, typed] = [newKey(39), newKey(48)]
  await inProfile(async (profile, directory) => {
    // The search finds both spellings, and a clean text is clean.
    for (const encoding of ['utf8', 'utf16le'] as const)
      expect(hasSecret(Buffer.from(`x${saved}y`, encoding), saved)).toBe(true)
    expect(hasSecret('nothing', saved)).toBe(false)

    const check = async () => {
      expect(isStored(profile, saved)).toBe(true)
      const encrypted = await filesWith(directory, cipherOf(saved))
      expect(encrypted.length).toBeGreaterThan(0)
      for (const file of encrypted) expect(file).toMatch(/^profile\/therss\.sqlite(-wal)?$/u)
      expect(await filesWith(directory, saved)).toEqual([])
      expect(await filesWith(directory, typed)).toEqual([])
    }
    await withWindow(profile, async (page, application) => {
      await openAnalysis(page)
      await page.getByRole('combobox', { name: '默认分析方式' }).selectOption('model-provider')
      await fillService(page)
      await saveKey(page, saved)
      // Another key that is typed and never saved.
      await typeKey(page, typed)
      await application.evaluate(({ session }) => session.defaultSession.flushStorageData())
      await check()
    })
    await check()
    const files = (await readdir(profile, { recursive: true })).map(String)
    expect(files).toEqual(expect.arrayContaining(['therss.sqlite', 'unified-ui.json']))
    expect(files.some((file) => file.startsWith('Local Storage'))).toBe(true)

    await withWindow(profile, async (page) => {
      await openAnalysis(page)
      await expect(page.getByLabel('密钥', { exact: true })).toHaveAccessibleDescription(/^已保存/u)
      expect(await isBoxEmpty(page)).toBe(true)
    })
  })
})

test('K7 字段中的密钥不发送也不保留，绕过页面时主进程拒绝，回执丢失也一样', async () => {
  const key = newKey(43)
  await inProfile(async (profile, directory) => {
    await withWindow(profile, async (page, application) => {
      const output = recordOutput(application, page)
      await openAnalysis(page)
      await watchSaves(application)
      await fillService(page)
      const warning = page.getByText('这一项中有密钥，已清空，请重新填写。密钥也要重新输入。')

      await typeInto(page, '模型', `model-${key}`)
      await typeKey(page, key)
      expect(await saveAndLook(page)).toBe(true)
      await expect(warning).toBeVisible()
      await expect(field(page, '模型')).toHaveValue('')
      // Once more without a key, and after another page.
      expect(await saveAndLook(page)).toBe(true)
      expect(await isOff(page, '保存')).toBe(true)
      await button(page, '统计').click()
      await openAnalysis(page)
      await expect(warning).toBeVisible()
      await expect(field(page, '名称')).toHaveValue(SERVICE.name)
      expect(await placesInPage(page, key)).toEqual([])
      expect(await saves(application)).toBe(0)

      // The page is left without a save.
      await typeInto(page, '名称', key)
      await typeKey(page, key)
      await button(page, '统计').click()
      await openAnalysis(page)
      await expect(field(page, '名称')).toHaveValue('')
      expect(await placesInPage(page, key)).toEqual([])

      const replies = await page.evaluate(
        async ([service, apiKey]) => {
          const save = window.therss!.unified!.saveProvider
          const input = { ...service, protocol: 'openai-compatible' as const, apiKey }
          return [
            await save({ ...input, name: apiKey }),
            await save({ ...input, baseUrl: `${service.baseUrl}/${apiKey}` }),
            await save({ ...input, model: apiKey }),
            await save({ ...input, baseUrl: `${service.baseUrl}?token=x` }),
            await save({ ...input, baseUrl: `${service.baseUrl}#token` }),
            await save({ ...input, baseUrl: 'https://user:pass@service.example' })
          ]
        },
        [SERVICE, key] as const
      )
      expect(hasSecret(JSON.stringify(replies), key)).toBe(false)
      expect(replies).toEqual(
        (['name', 'baseUrl', 'model'] as const)
          .map((name) => ({ status: 'refused', reason: 'contains-key', fields: [name] }))
          .concat(
            Array(3).fill({ status: 'refused', reason: 'invalid', fields: ['baseUrl'] }) as never
          )
      )
      expect(storedService(profile)).toBeUndefined()

      // It was stored, but the answer never came.
      await fillService(page)
      await loseAnswers(application, true)
      await typeKey(page, key)
      expect(await saveAndLook(page)).toBe(true)
      await expect(page.getByText('不能确认密钥是否已更换。', { exact: false })).toBeVisible()
      expect(isStored(profile, key)).toBe(true)
      expect(await placesInPage(page, key)).toEqual([])
      expect(hasSecret(output(), key)).toBe(false)
    })
    expect(await filesWith(directory, key)).toEqual([])
  })
})

test('K7 改变地址或接口类型时要新密钥，旧密钥不变', async () => {
  const [old, next] = [newKey(35), newKey(47)]
  await inProfile((profile) =>
    withWindow(profile, async (page) => {
      await openAnalysis(page)
      await fillService(page)
      await saveKey(page, old)
      await field(page, '地址').fill('https://other.example/v1')
      const reason = '改变接口类型或地址后，请输入新密钥，或先清除已保存的密钥。'
      await expect(page.getByText(reason, { exact: true })).toBeVisible()
      await button(page, '保存').click()
      await expect(statuses(page).getByText(reason, { exact: false })).toBeVisible()
      expect(storedService(profile)).toMatchObject({ base_url: SERVICE.baseUrl })
      expect(isStored(profile, old)).toBe(true)
      await saveKey(page, next)
      expect(storedService(profile)).toMatchObject({ base_url: 'https://other.example/v1' })
      expect(isStored(profile, next)).toBe(true)
    })
  )
})

test('K7 以前保存的不合规地址不显示，重新填写前不能测试', async () => {
  const secret = newKey(32)
  await inProfile(async (profile) => {
    await withWindow(profile, async (page) => {
      await openAnalysis(page)
      await fillService(page)
      await button(page, '保存').click()
      await expect(statuses(page).getByText('已保存', { exact: true })).toBeVisible()
    })
    const database = new Database(join(profile, 'therss.sqlite'))
    database
      .prepare('UPDATE model_provider SET base_url = ?')
      .run(`https://service.example/v1?token=${secret}`)
    database.close()
    await withWindow(profile, async (page) => {
      await openAnalysis(page)
      await expect(field(page, '地址')).toHaveValue('')
      await expect(field(page, '地址')).toHaveAccessibleDescription(/请重新填写地址/u)
      expect(await isOff(page, '测试连接')).toBe(true)
      expect(await placesInPage(page, secret)).toEqual([])
      expect(await page.evaluate(() => window.therss!.unified!.testProvider())).toEqual({
        ...{ status: 'refused', reason: 'no-provider' }
      })
      await field(page, '地址').fill(SERVICE.baseUrl)
      await button(page, '保存').click()
      await expect(statuses(page).getByText('已保存', { exact: true })).toBeVisible()
      expect(await isOff(page, '测试连接')).toBe(false)
    })
  })
})

test('K8 失败的测试不在输出、HTML 报告和附件中留下密钥', async () => {
  test.setTimeout(90_000)
  const key = newKey(50)
  await withTemporaryDirectory(async (output) => {
    const child = spawn(
      execPath,
      [
        ...['node_modules/@playwright/test/cli.js', 'test'],
        ...['--config', 'e2e/support/keyFailure.config.ts']
      ],
      {
        env: { ...env, THERSS_KEY_FAILURE_OUTPUT: output, THERSS_KEY_FAILURE_KEY: key },
        stdio: ['ignore', 'pipe', 'pipe']
      }
    )
    const parts: Buffer[] = []
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (data: Buffer) => parts.push(data))
    const code = await new Promise((done) => child.once('close', done))
    const text = Buffer.concat(parts)
    // The search finds the key when it is there.
    expect(hasSecret(Buffer.concat([text, Buffer.from(key)]), key)).toBe(true)
    expect(hasSecret(text, key)).toBe(false)
    // They failed for the reason that was meant, both of them.
    expect(code).toBe(1)
    expect(text.toString().match(/Error: the failure on purpose/gu)).toHaveLength(2)

    const html = await readFile(join(output, 'report/index.html'), 'utf8')
    const report = partsOfReport(html)
    expect([...report].filter(([, part]) => hasSecret(part, key)).map(([name]) => name)).toEqual([])
    expect([...report.values()].some((part) => hasSecret(part, 'the failure on purpose'))).toBe(
      true
    )
    // The attachments, and everything else that the tests wrote, with the profiles.
    expect(await filesWith(output, key)).toEqual([])
    const files = (await readdir(output, { recursive: true })).map(String)
    expect(files.filter((file) => /\.(zip|png|webm)$/u.test(file))).toEqual([])
  })
})

test('B1 研究背景、默认方式和测试连接在窗口中可用，重新启动后保留', async () => {
  await inProfile(async (profile) => {
    const text = '剪'.repeat(4_000)
    await withWindow(profile, async (page) => {
      await openAnalysis(page)
      const background = field(page, '研究背景')
      await background.fill(`${text}枝`)
      await expect(page.getByText('4,001 / 4,000 字符')).toBeVisible()
      expect(await isOff(page, '保存研究背景')).toBe(true)
      await background.fill(text)
      await button(page, '保存研究背景').click()
      await expect(statuses(page).getByText('已保存', { exact: true })).toBeVisible()
      const runner = page.getByRole('combobox', { name: '默认分析方式' })
      await expect(runner.locator('option')).toHaveText([
        ...['自动', '模型服务（不可用）', /^本机 Claude Code（/u, /^本机 Codex（/u]
      ])
      await runner.selectOption('model-provider')
      await expect(page.getByText('模型服务现在不可用')).toBeVisible()

      await fillService(page)
      expect(await isOff(page, '测试连接')).toBe(true)
      await button(page, '保存').click()
      await expect(runner.locator('option').nth(1)).toHaveText('模型服务（可用）')
      await button(page, '测试连接').click()
      await expect(page.getByText('连接成功')).toBeVisible()
      await expect(page.getByText(/^测试时间：\d{4}年\d{1,2}月\d{1,2}日 /u)).toBeVisible()
      await field(page, '名称').fill('Other')
      await expect(page.getByText('先保存，再测试')).toBeVisible()
      expect(await isOff(page, '测试连接')).toBe(true)
    })
    await withWindow(profile, async (page) => {
      await openAnalysis(page)
      await expect(field(page, '研究背景')).toHaveValue(text)
      await expect(page.getByRole('combobox', { name: '默认分析方式' })).toHaveValue(
        'model-provider'
      )
      await expect(field(page, '名称')).toHaveValue(SERVICE.name)
      await field(page, '研究背景').fill('')
      await button(page, '保存研究背景').click()
      await expect(page.getByText('0 / 4,000 字符')).toBeVisible()
      await expect
        .poll(() => page.evaluate(() => window.therss!.getDiscoverPersonalizationSettings()))
        .toMatchObject({ prompt: '' })
    })
  })
})

test('B1 密钥回执丢失后不能测试，直到保存新密钥、继续使用或清除', async () => {
  await inProfile((profile) =>
    withWindow(profile, async (page, application) => {
      await openAnalysis(page)
      await watchSaves(application)
      await fillService(page)
      await saveKey(page, newKey(34))
      const uncertain = page.getByText('不能确认密钥是否已更换。', { exact: false })
      const lose = async () => {
        await loseAnswers(application, true)
        await typeKey(page, newKey(38))
        expect(await saveAndLook(page)).toBe(true)
        await expect(uncertain).toBeVisible()
        expect(await isOff(page, '测试连接')).toBe(true)
        await loseAnswers(application, false)
      }
      const settled = async () => {
        await expect(uncertain).toHaveCount(0)
        expect(await isOff(page, '测试连接')).toBe(false)
      }
      await lose()
      await field(page, '名称').fill('Other')
      await button(page, '保存').click()
      await expect(statuses(page).getByText('已保存', { exact: true })).toBeVisible()
      await expect(uncertain).toBeVisible()
      expect(await isOff(page, '测试连接')).toBe(true)
      await saveKey(page, newKey(42))
      await settled()
      await lose()
      await button(page, '继续使用现在的设置').click()
      await settled()
      await lose()
      await button(page, '清除密钥').click()
      await page.getByRole('dialog').getByRole('button', { name: '清除', exact: true }).click()
      await expect(page.getByText('已清除密钥')).toBeVisible()
      await settled()
      expect(storedService(profile)).toMatchObject({ name: 'Other', secret_ciphertext: null })
    })
  )
})

test('B1 试用拒绝保存、测试和清除，页面写“试用中不提供”', async () => {
  const key = newKey(44)
  await withTrial(async ({ page, application, trial }) => {
    const output = recordOutput(application, page)
    await openAnalysis(page)
    await expect(page.getByText('试用中不提供', { exact: true })).toBeVisible()
    for (const name of ['保存', '测试连接', '清除密钥']) expect(await isOff(page, name)).toBe(true)
    const replies = await page.evaluate(
      async ([service, apiKey]) => {
        const { unified } = window.therss!
        const input = { ...service, protocol: 'openai-compatible' as const, apiKey }
        return [
          await unified!.saveProvider(input),
          await unified!.testProvider(),
          await unified!.clearProviderKey()
        ]
      },
      [SERVICE, key] as const
    )
    expect(hasSecret(JSON.stringify(replies), key)).toBe(false)
    expect(replies).toEqual([
      { status: 'refused', reason: 'trial', fields: [] },
      { status: 'refused', reason: 'trial' },
      { status: 'not-saved' }
    ])
    expect(await filesWith(trial.base, key)).toEqual([])
    expect(hasSecret(output(), key)).toBe(false)
  })
})
