// @vitest-environment jsdom

import { randomBytes } from 'node:crypto'
import { act, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelProviderInput, ModelProviderSummary } from '../../../../../shared/models'
import type { WorkKey } from '../../../../../shared/library'
import type {
  ClearProviderKeyResult,
  SaveProviderResult,
  TestProviderResult
} from '../../../../../shared/unifiedSettings'
import { fakeApi, renderWithServices } from '../../app/services.testSupport'
import { fakeUnified } from '../../app/unified.testSupport'
import { providerCopy as copy } from '../../copy/analysisSettings'
import { settingStateCopy, SETTINGS_TAB_NAMES } from '../../copy/settings'
import { PAGE_NAMES } from '../../copy/common'
import { FakeMethod, FakeReader, flush } from '../../today/fakeReader.testSupport'
import { renderApp } from '../../unifiedApp.testSupport'
import { AnalysisSettings } from './AnalysisSettings'

vi.mock('../../search/SearchBox', () => ({ SearchBox: () => <p>Search box</p> }))

const NOW = '2026-12-30T01:00:00.000Z'
const stored: ModelProviderSummary = {
  ...{ id: 'default', name: 'Local', protocol: 'openai-compatible', model: 'small' },
  ...{ baseUrl: 'https://models.example.test/v1', hasCredential: true, updatedAt: NOW }
}
/** Synthetic, new for every use, and never part of a message: the tests compare in here only. */
const newKey = (length = 40) => randomBytes(length).toString('hex').slice(0, length)

let provider: ModelProviderSummary | null
let read: FakeMethod<void, ModelProviderSummary | null>
let save: FakeMethod<ModelProviderInput, SaveProviderResult>
let test: FakeMethod<void, TestProviderResult>
let clear: FakeMethod<void, ClearProviderKeyResult>
beforeEach(() => {
  provider = stored
  read = new FakeMethod<void, ModelProviderSummary | null>(() => provider)
  save = new FakeMethod<ModelProviderInput, SaveProviderResult>(({ apiKey, ...fields }) => {
    const hasCredential = apiKey !== undefined || provider?.hasCredential === true
    provider = { id: 'default', ...fields, hasCredential, updatedAt: NOW }
    return { status: 'saved', provider }
  })
  test = new FakeMethod<void, TestProviderResult>(() => ({ status: 'connected', testedAt: NOW }))
  clear = new FakeMethod<void, ClearProviderKeyResult>(() => {
    provider = { ...stored, hasCredential: false }
    return { status: 'cleared', provider }
  })
})

const openPage = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: PAGE_NAMES.settings }))
  await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.analysis }))
  await act(flush)
}
async function open(mode: 'normal' | 'trial' = 'normal') {
  const { api } = fakeUnified(
    { mode },
    {
      saveProvider: save.invoke,
      testProvider: () => test.invoke(),
      clearProviderKey: () => clear.invoke()
    }
  )
  const app = renderApp(new FakeReader(), {
    unified: api,
    getModelProvider: () => read.invoke(),
    getDiscoverPersonalizationSettings: async () => null
  })
  await openPage(app.user)
  return app
}
const field = (name: 'name' | 'baseUrl' | 'model') =>
  screen.getByRole<HTMLInputElement>('textbox', { name: copy.fields[name] })
const protocol = () => screen.getByRole<HTMLSelectElement>('combobox', { name: '接口类型' })
/** A password box has no role. */
const box = () => screen.getByLabelText<HTMLInputElement>(copy.fields.apiKey)
const button = (name: string) => screen.getByRole('button', { name })
const press = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(button(name))
  await act(flush)
}
const isOff = (name: string) => button(name).getAttribute('aria-disabled') === 'true'
const change = async (
  user: ReturnType<typeof userEvent.setup>,
  element: HTMLInputElement,
  text: string
) => {
  await user.clear(element)
  await user.type(element, text)
}
/** Everything that a person or a screen reader can get out of the page. */
const pageHas = (secret: string) =>
  document.documentElement.outerHTML.includes(secret) ||
  [...document.querySelectorAll('input, textarea')].some((element) =>
    (element as HTMLInputElement).value.includes(secret)
  )
/** The key has the same word for another thing. */
const isSaved = () =>
  screen.getAllByText(settingStateCopy.saved).some((text) => text.matches('.tr-setting-status'))
const sentKeys = () => save.calls.map(({ args }) => args.apiKey)

describe('the form of the model service', () => {
  it('shows what is stored, and saves only a change', async () => {
    const { user } = await open()
    expect(field('name')).toHaveValue('Local')
    expect(protocol()).toHaveValue('openai-compatible')
    expect([...protocol().options].map(({ text }) => text)).toEqual([
      ...['OpenAI 兼容', 'Anthropic 兼容']
    ])
    expect(field('baseUrl')).toHaveValue(stored.baseUrl)
    expect(field('model')).toHaveValue('small')
    expect(screen.getByText(copy.hasKey)).toBeVisible()
    expect(box().type).toBe('password')
    expect(box()).toHaveAttribute('autocomplete', 'off')
    expect(isOff(copy.save)).toBe(true)
    await change(user, field('name'), 'Desk')
    await press(user, copy.save)
    expect(save.calls.map(({ args }) => args)).toEqual([
      { name: 'Desk', protocol: 'openai-compatible', baseUrl: stored.baseUrl, model: 'small' }
    ])
    expect(isSaved()).toBe(true)
    expect(isOff(copy.save)).toBe(true)
  })

  it('sets up the first service, and needs its three texts', async () => {
    provider = null
    const { user } = await open()
    expect(screen.getByText(copy.noKey)).toBeVisible()
    await user.type(field('name'), 'Desk')
    expect(screen.getByText(copy.needsFields)).toBeVisible()
    expect(isOff(copy.save)).toBe(true)
    await user.selectOptions(protocol(), 'anthropic-compatible')
    await user.type(field('baseUrl'), 'http://localhost:8080')
    await user.type(field('model'), 'small')
    expect(screen.queryByText(copy.needsFields)).toBeNull()
    await press(user, copy.save)
    expect(save.calls).toHaveLength(1)
    expect('apiKey' in save.last.args).toBe(false)
    expect(isOff(copy.test)).toBe(false)
  })

  it('keeps the draft without the key while another page is shown', async () => {
    const { user } = await open()
    const key = newKey()
    await change(user, field('model'), 'large')
    await user.type(box(), key)
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.statistics }))
    await openPage(user)
    expect(field('model')).toHaveValue('large')
    expect(box().value === '').toBe(true)
    expect(pageHas(key)).toBe(false)
  })

  it('forgets the draft when the stored text is typed again', async () => {
    const { user } = await open()
    const leaveAndReturn = async () => {
      await user.click(screen.getByRole('button', { name: PAGE_NAMES.statistics }))
      await openPage(user)
    }
    await change(user, field('name'), 'Desk')
    await user.selectOptions(protocol(), 'anthropic-compatible')
    await leaveAndReturn()
    expect(field('name')).toHaveValue('Desk')
    await change(user, field('name'), 'Local')
    await leaveAndReturn()
    // One of the two is still changed.
    expect(protocol()).toHaveValue('anthropic-compatible')
    await user.selectOptions(protocol(), 'openai-compatible')
    await leaveAndReturn()
    expect(field('name')).toHaveValue('Local')
    expect(protocol()).toHaveValue('openai-compatible')
    expect([copy.save, copy.test].map(isOff)).toEqual([true, false])
  })

  it('says which field was refused, and that the key has to be typed again', async () => {
    const { user } = await open()
    save.auto = () => ({ status: 'refused', reason: 'invalid', fields: ['baseUrl', 'apiKey'] })
    await user.type(box(), newKey())
    await press(user, copy.save)
    expect(screen.getByText(copy.refused.invalid)).toBeVisible()
    expect(field('baseUrl')).toHaveAccessibleDescription(
      expect.stringContaining(copy.invalid.baseUrl)
    )
    expect(field('baseUrl')).toBeInvalid()
    expect(screen.getByText(copy.invalid.apiKey)).toBeVisible()
    expect(screen.getByText(copy.keyNotSaved)).toBeVisible()
    await user.type(field('baseUrl'), 'x')
    expect(field('baseUrl')).toBeValid()
    expect(screen.queryByText(copy.refused.invalid)).toBeNull()
  })

  it.each(['no-encryption', 'trial', 'key-required'] as const)(
    'explains the refusal %s',
    async (reason) => {
      const { user } = await open()
      save.auto = () => ({ status: 'refused', reason, fields: [] })
      await change(user, field('name'), 'Desk')
      await press(user, copy.save)
      expect(screen.getByText(copy.refused[reason])).toBeVisible()
      expect(field('name')).toHaveValue('Desk')
    }
  )

  it('reads again after a failure', async () => {
    const { auto } = read
    read.auto = () => Promise.reject(new Error('private'))
    const { user, container } = await open()
    expect(screen.getByText(copy.unreadable)).toBeVisible()
    expect(container).not.toHaveTextContent('private')
    read.auto = auto
    const row = screen.getByText(copy.unreadable).closest<HTMLElement>('.tr-setting')!
    await user.click(within(row).getByRole('button', { name: copy.retry }))
    await act(flush)
    expect(field('name')).toHaveValue('Local')
  })

  it('does not show an unsafe old address, and asks for another one (K7)', async () => {
    provider = { ...stored, baseUrl: '' }
    const { user } = await open()
    expect(field('baseUrl')).toHaveValue('')
    expect(field('baseUrl')).toHaveAccessibleDescription(expect.stringContaining(copy.addressAgain))
    expect(isOff(copy.test)).toBe(true)
    await user.click(button(copy.test))
    expect(test.calls).toHaveLength(0)
  })
})

describe('the key (K1, K2, K7)', () => {
  const answers: readonly (readonly [string, () => void, 'saved' | 'other'])[] = [
    ['saved', () => undefined, 'saved'],
    [
      'refused',
      () => (save.auto = () => ({ status: 'refused', reason: 'no-encryption', fields: [] })),
      'other'
    ],
    ['not saved', () => (save.auto = () => ({ status: 'not-saved' })), 'other'],
    ['a lost answer', () => (save.auto = () => Promise.reject(new Error('lost'))), 'other'],
    ['an answer that is not valid', () => (save.auto = () => ({}) as never), 'other'],
    [
      'a lost answer and no reading',
      () => {
        save.auto = () => Promise.reject(new Error('lost'))
        read.auto = () => Promise.reject(new Error('unreadable'))
      },
      'other'
    ]
  ]
  it.each(answers)('is sent once and leaves the box at once: %s', async (_name, prepare, end) => {
    const { user } = await open()
    prepare()
    const key = newKey()
    await user.type(box(), key)
    // Nothing waits between the press and this check.
    act(() => button(copy.save).click())
    expect(box().value === '').toBe(true)
    await act(flush)
    expect(sentKeys().map((sent) => sent === key)).toEqual([true])
    expect(box().value === '').toBe(true)
    expect(pageHas(key)).toBe(false)
    act(() => button(copy.save).click())
    await act(flush)
    expect(save.calls).toHaveLength(1)
    if (end === 'saved') expect(screen.queryByText(copy.keyNotSaved)).toBeNull()
  })

  it('leaves the box while the answer is late, also for a second press', async () => {
    save.auto = null
    const { user, unmount } = await open()
    const key = newKey()
    await user.type(box(), key)
    await user.dblClick(button(copy.save))
    expect(box().value === '').toBe(true)
    expect(box().readOnly).toBe(true)
    expect(button(copy.save)).toHaveFocus()
    expect(screen.getByText(settingStateCopy.saving)).toBeVisible()
    await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.appearance }))
    await openPage(user)
    expect(box().value === '').toBe(true)
    expect(isOff(copy.save)).toBe(true)
    save.last.reply({ status: 'saved', provider: stored })
    await act(flush)
    expect(isSaved()).toBe(true)
    expect(save.calls).toHaveLength(1)
    unmount()
  })

  it('is not in the box after another tab, and is no attribute of it', async () => {
    const { user } = await open()
    const key = newKey()
    await user.type(box(), key)
    expect(document.documentElement.outerHTML.includes(key)).toBe(false)
    const before = box()
    await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.appearance }))
    expect(before.value === '').toBe(true)
    await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.analysis }))
    expect(box().value === '').toBe(true)
  })

  it('keeps the stored key when only spaces are typed', async () => {
    const { user } = await open()
    await user.type(box(), '   ')
    expect(isOff(copy.save)).toBe(true)
    await change(user, field('name'), 'Desk')
    await press(user, copy.save)
    expect('apiKey' in save.last.args).toBe(false)
  })

  it.each(['name', 'baseUrl', 'model'] as const)(
    'empties the field %s with the key and sends nothing, also with the next press',
    async (name) => {
      const { user } = await open()
      const key = newKey()
      await change(user, field(name), `https://x.example.test/${key}`)
      await user.type(box(), key)
      await press(user, copy.save)
      expect(save.calls).toHaveLength(0)
      expect(pageHas(key)).toBe(false)
      expect(field(name).value === '').toBe(true)
      expect(field(name)).toHaveAccessibleDescription(expect.stringContaining(copy.containsKey))
      await press(user, copy.save)
      expect(save.calls).toHaveLength(0)
      await user.click(screen.getByRole('button', { name: PAGE_NAMES.statistics }))
      await openPage(user)
      expect(pageHas(key)).toBe(false)
      expect(field(name).value === '').toBe(true)
      expect(field(name)).toHaveAccessibleDescription(expect.stringContaining(copy.containsKey))
    }
  )

  it('empties the field when the page is left without a save', async () => {
    const { user } = await open()
    const key = newKey()
    await change(user, field('model'), key)
    await user.type(box(), key)
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.statistics }))
    await openPage(user)
    expect(pageHas(key)).toBe(false)
    expect(field('model').value === '').toBe(true)
    expect(field('model')).toHaveAccessibleDescription(expect.stringContaining(copy.containsKey))
  })

  it('finds it in a draft of an earlier visit, too', async () => {
    const { user } = await open()
    const key = newKey()
    await change(user, field('model'), key)
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.statistics }))
    await openPage(user)
    await user.type(box(), key)
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.statistics }))
    await openPage(user)
    expect(field('model').value === '').toBe(true)
  })

  it('empties what the main process names', async () => {
    const { user } = await open()
    save.auto = () => ({ status: 'refused', reason: 'contains-key', fields: ['model'] })
    await change(user, field('model'), 'large')
    await user.type(box(), newKey())
    await press(user, copy.save)
    expect(field('model').value === '').toBe(true)
    expect(screen.getByText(copy.containsKey)).toBeVisible()
  })

  it('leaves the fields alone when the key is an ordinary short word', async () => {
    const key = newKey(7)
    provider = { ...stored, model: key }
    const { user } = await open()
    await user.type(box(), key)
    await press(user, copy.save)
    expect(sentKeys().map((sent) => sent === key)).toEqual([true])
    expect(field('model').value === key).toBe(true)
  })

  it('says why another address or type needs a new key', async () => {
    const { user } = await open()
    expect(screen.queryByText(copy.keyRequired)).toBeNull()
    await user.selectOptions(protocol(), 'anthropic-compatible')
    expect(screen.getByText(copy.keyRequired)).toBeVisible()
    await user.type(box(), newKey())
    expect(screen.queryByText(copy.keyRequired)).toBeNull()
    await user.clear(box())
    await user.selectOptions(protocol(), 'openai-compatible')
    await user.type(field('baseUrl'), '/other')
    expect(screen.getByText(copy.keyRequired)).toBeVisible()
  })
})

const testOff = () => screen.queryByText(copy.testOff.changed)

describe('the test of the connection (B1)', () => {
  it.each([
    ['connected', '连接成功'],
    ['authentication_failed', '密钥被拒绝'],
    ['dns_failed', '找不到地址'],
    ['model_not_found', '找不到模型'],
    ['timeout', '超时'],
    ['protocol_error', '回复格式不对'],
    ['network_error', '网络错误']
  ] as const)('says %s and when', async (status, text) => {
    test.auto = () => ({ status, testedAt: NOW })
    const { user } = await open()
    await press(user, copy.test)
    expect(test.calls).toHaveLength(1)
    expect(screen.getByText(text)).toBeVisible()
    expect(screen.getByText(copy.testedAt(NOW))).toBeVisible()
  })

  it.each([
    [{ status: 'failed' }, copy.testFailed],
    [{ status: 'refused', reason: 'no-provider' }, copy.noProvider],
    [{ status: 'refused', reason: 'trial' }, copy.notInTrial]
  ] as const)('explains %o', async (result, text) => {
    test.auto = () => result
    const { user } = await open()
    await press(user, copy.test)
    expect(screen.getByText(text)).toBeVisible()
  })

  it('runs once, and the result goes away with a save or a clear', async () => {
    test.auto = null
    const { user } = await open()
    expect(screen.getByText(copy.testText)).toBeVisible()
    await user.dblClick(button(copy.test))
    expect(test.calls).toHaveLength(1)
    expect(screen.getByText(copy.testing)).toBeVisible()
    expect(isOff(copy.clear)).toBe(true)
    test.last.reply({ status: 'connected', testedAt: NOW })
    await act(flush)
    expect(screen.getByText('连接成功')).toBeVisible()
    await change(user, field('name'), 'Desk')
    await press(user, copy.save)
    expect(screen.queryByText('连接成功')).toBeNull()
    test.auto = () => ({ status: 'connected', testedAt: NOW })
    await press(user, copy.test)
    await press(user, copy.clear)
    await press(user, copy.clearNow)
    expect(screen.queryByText('连接成功')).toBeNull()
  })

  it('is off for a changed form, a typed key and no service', async () => {
    const { user, unmount } = await open()
    await user.type(field('model'), 'x')
    expect(testOff()).toBeVisible()
    await user.click(button(copy.test))
    expect(test.calls).toHaveLength(0)
    await user.type(field('model'), '{Backspace}')
    expect(testOff()).toBeNull()
    await user.type(box(), newKey())
    expect(testOff()).toBeVisible()
    unmount()
    provider = null
    await open()
    expect(screen.getByText(copy.testOff.nothing)).toBeVisible()
    expect(isOff(copy.test)).toBe(true)
  })
})

describe('a lost answer to a key (B1)', () => {
  const lose = async () => {
    const app = await open()
    const { auto } = save
    save.auto = () => Promise.reject(new Error('lost'))
    await app.user.type(box(), newKey())
    await press(app.user, copy.save)
    save.auto = auto
    expect(screen.getByText(copy.uncertain)).toBeVisible()
    expect(screen.getByText(copy.testOff.uncertain)).toBeVisible()
    return app
  }
  const isUncertain = () => screen.queryByText(copy.uncertain) !== null && isOff(copy.test)

  it('shows what is stored, and a saved name says nothing about the key', async () => {
    const { user } = await lose()
    const list = screen.getByRole('group', { name: copy.stored })
    for (const text of ['Local', 'OpenAI 兼容', stored.baseUrl, 'small'])
      expect(within(list).getByText(text)).toBeVisible()
    await change(user, field('name'), 'Desk')
    await press(user, copy.save)
    expect(save.calls).toHaveLength(2)
    expect(isUncertain()).toBe(true)
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.statistics }))
    await openPage(user)
    expect(isUncertain()).toBe(true)
  })

  it('ends with a new key that was saved', async () => {
    const { user } = await lose()
    save.auto = () => ({ status: 'not-saved' })
    await user.type(box(), newKey())
    await press(user, copy.save)
    expect(isUncertain()).toBe(true)
    save.auto = () => ({ status: 'saved', provider: stored })
    await user.type(box(), newKey())
    await press(user, copy.save)
    expect(isUncertain()).toBe(false)
    expect(isOff(copy.test)).toBe(false)
  })

  it('ends when the user keeps the present settings', async () => {
    const { user } = await lose()
    await change(user, field('name'), 'Desk')
    await press(user, copy.keepCurrent)
    expect(isUncertain()).toBe(false)
    expect(field('name')).toHaveValue('Local')
    expect(isOff(copy.test)).toBe(false)
  })

  it('ends when the key was cleared', async () => {
    const { user } = await lose()
    await press(user, copy.clear)
    await press(user, copy.clearNow)
    expect(screen.getByText(copy.noKey)).toBeVisible()
    expect(isUncertain()).toBe(false)
    expect(isOff(copy.test)).toBe(false)
  })

  it('keeps the draft, and drops one that was stored after all', async () => {
    const { user } = await open()
    save.auto = () => Promise.reject(new Error('lost'))
    await change(user, field('name'), 'Desk')
    await press(user, copy.save)
    expect(field('name')).toHaveValue('Desk')
    expect(screen.getByText(settingStateCopy.unknown)).toBeVisible()
    expect(
      within(screen.getByRole('group', { name: copy.stored })).getByText('Local')
    ).toBeVisible()
    // Without a key there is no doubt about the key.
    expect(screen.queryByText(copy.uncertain)).toBeNull()
    save.auto = ({ apiKey: _key, ...fields }) => {
      provider = { ...stored, ...fields }
      return Promise.reject(new Error('lost'))
    }
    await press(user, copy.save)
    expect(isOff(copy.save)).toBe(true)
    expect(isOff(copy.test)).toBe(false)
  })
})

describe('what is lost with the window', () => {
  const show = async () => {
    const { api } = fakeUnified({}, { saveProvider: save.invoke })
    const answers = { unified: api, getModelProvider: () => read.invoke() }
    const view = renderWithServices(<AnalysisSettings />, fakeApi(undefined, answers))
    await act(flush)
    const isUnsaved = () => view.services.unsaved.answer().settings
    return { ...view, user: userEvent.setup(), isUnsaved }
  }

  it('is a changed field, a typed key and a key that nobody can confirm', async () => {
    const { user, isUnsaved, services, rerender } = await show()
    expect(isUnsaved()).toBe(false)
    await user.type(field('name'), 'x')
    expect(isUnsaved()).toBe(true)
    await user.type(field('name'), '{Backspace}')
    expect(isUnsaved()).toBe(false)
    await user.type(box(), newKey())
    expect(isUnsaved()).toBe(true)
    save.auto = () => Promise.reject(new Error('lost'))
    await press(user, copy.save)
    expect(isUnsaved()).toBe(true)
    expect(services.forms.isChanged()).toBe(false)
    rerender(<p />)
    expect(isUnsaved()).toBe(true)
    rerender(<AnalysisSettings />)
    await press(user, copy.keepCurrent)
    expect(isUnsaved()).toBe(false)
  })

  it('is nothing as soon as the stored text is typed again over a draft', async () => {
    const { user, isUnsaved, services, rerender } = await show()
    await change(user, field('name'), 'Desk')
    rerender(<p />)
    rerender(<AnalysisSettings />)
    await act(flush)
    expect(field('name')).toHaveValue('Desk')
    expect([isUnsaved(), services.forms.isChanged()]).toEqual([true, true])
    await change(user, field('name'), 'Local')
    expect([isUnsaved(), services.forms.isChanged()]).toEqual([false, false])
  })

  it('empties the box and checks the fields when a record opens in front', async () => {
    const { user, services } = await show()
    act(() => services.shell.openSettings('analysis'))
    const key = newKey()
    await change(user, field('name'), key)
    await user.type(box(), key)
    // Until now nothing outside the form has it.
    expect(services.forms.getSnapshot().provider).toBeNull()
    act(() => services.shell.openWork('arxiv:2612.00001' as WorkKey))
    expect(box().value === '').toBe(true)
    expect(field('name').value === '').toBe(true)
    expect(services.forms.getSnapshot().provider?.name).toBe('')
  })
})

describe('clearing the key (B1)', () => {
  it('asks first, and is off without a key', async () => {
    const { user } = await open()
    await press(user, copy.clear)
    expect(screen.getByRole('dialog', { name: copy.clearQuestion })).toBeVisible()
    await press(user, copy.cancel)
    expect(clear.calls).toHaveLength(0)
    expect(button(copy.clear)).toHaveFocus()
    await press(user, copy.clear)
    await press(user, copy.clearNow)
    expect(clear.calls).toHaveLength(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText(copy.noKey)).toBeVisible()
    expect(screen.getByText(copy.cleared)).toBeVisible()
    expect(isOff(copy.clear)).toBe(true)
    await press(user, copy.clear)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the changed address, so that it can be saved without a key', async () => {
    const { user } = await open()
    await user.type(field('baseUrl'), '/other')
    await press(user, copy.clear)
    await press(user, copy.clearNow)
    expect(field('baseUrl')).toHaveValue(`${stored.baseUrl}/other`)
    expect(screen.queryByText(copy.keyRequired)).toBeNull()
    expect(isOff(copy.save)).toBe(false)
  })

  const ends = [
    ['the key is gone', false, copy.cleared, copy.noKey],
    ['the key is still there', true, copy.notCleared, copy.hasKey]
  ] as const
  /** The answer is lost. `hasCredential` is what the main process has after it. */
  const loseClear = async (
    user: ReturnType<typeof userEvent.setup>,
    hasCredential: boolean
  ): Promise<void> => {
    clear.auto = () => {
      provider = { ...stored, hasCredential }
      return Promise.reject(new Error('lost'))
    }
    await press(user, copy.clear)
    await press(user, copy.clearNow)
  }
  const isUnclear = () =>
    [settingStateCopy.unknown, settingStateCopy.unread].some(
      (text) => screen.queryByText(text, { exact: false }) !== null
    )

  it.each(ends)('reads what a lost answer came to: %s', async (_name, has, text, key) => {
    const { user } = await open()
    await loseClear(user, has)
    expect(screen.getByText(text)).toBeVisible()
    expect(screen.getByText(key)).toBeVisible()
    expect(isUnclear()).toBe(false)
    expect([copy.test, copy.clear].map(isOff)).toEqual([false, !has])
    expect(clear.calls).toHaveLength(1)
  })

  it.each(ends)(
    'reads once, and stays off until the user reads again: %s',
    async (_name, has, text, key) => {
      const { user } = await open()
      let reads = 0
      // Only the first one fails, so another one that nobody asked for would be seen.
      read.auto = () => (++reads === 1 ? Promise.reject(new Error('unreadable')) : provider)
      await loseClear(user, has)
      expect(screen.getByText(settingStateCopy.unread, { exact: false })).toBeVisible()
      expect([copy.cleared, copy.notCleared].map((end) => screen.queryByText(end))).toEqual([
        ...[null, null]
      ])
      expect([copy.save, copy.test, copy.clear].map(isOff)).toEqual([true, true, true])
      await press(user, settingStateCopy.reread)
      expect(screen.getByText(text)).toBeVisible()
      expect(screen.getByText(key)).toBeVisible()
      expect(isUnclear()).toBe(false)
      expect([copy.test, copy.clear].map(isOff)).toEqual([false, !has])
      expect(clear.calls).toHaveLength(1)
    }
  )

  it.each(ends)('ends the doubt about a new key only when %s', async (_name, has) => {
    const { user } = await open()
    save.auto = () => Promise.reject(new Error('lost'))
    await user.type(box(), newKey())
    await press(user, copy.save)
    await loseClear(user, has)
    expect(screen.queryByText(copy.uncertain) !== null).toBe(has)
    expect(isOff(copy.test)).toBe(has)
  })
})

describe('the trial', () => {
  it('offers nothing of the model service', async () => {
    const { user } = await open('trial')
    expect(screen.getAllByText(copy.notInTrial).length).toBeGreaterThan(0)
    for (const name of [copy.save, copy.test, copy.clear]) {
      expect(isOff(name)).toBe(true)
      await press(user, name)
    }
    expect(box().readOnly).toBe(true)
    expect([save, test, clear].map(({ calls }) => calls.length)).toEqual([0, 0, 0])
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
