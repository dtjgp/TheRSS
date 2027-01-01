// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LibraryPage, Reply } from '../../../../shared/library'
import type { ReaderSettings } from '../../../../shared/readerState'
import type { Failed, NotSaved, Unknown, WikiState } from '../../../../shared/unifiedSettings'
import { createServices } from '../app/services'
import { fakeApi } from '../app/services.testSupport'
import { fakeUnified } from '../app/unified.testSupport'
import { connectionsCopy } from '../copy/connections'
import { detailCopy } from '../copy/detail'
import { WIKI_NAMES, workListCopy } from '../copy/library'
import { readingSettingsCopy } from '../copy/reading'
import { SETTINGS_TAB_NAMES, type SettingsTabId } from '../copy/settings'
import { PAGE_NAMES } from '../copy/common'
import * as page from '../library/libraryPage.testSupport'
import { versionOf } from '../paper/analysis/analysis.testSupport'
import { FakeMethod, FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { config, OTHER_SCOPE, SCOPE, settings } from '../today/today.testSupport'

/**
 * What another page shows after a setting was changed. The user can go there before the answer to
 * the change arrives. The table of all settings and pages is in the report of this correction.
 */
const { id, keyOf, lists, settle, shownKeys } = page

beforeEach(page.newReader)

const openTab = async (user: UserEvent, tab: SettingsTabId) => {
  await user.click(screen.getByRole('button', { name: PAGE_NAMES.settings }))
  await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES[tab] }))
  await settle()
}
const backToLibrary = async (user: UserEvent) => {
  await user.click(screen.getByRole('button', { name: PAGE_NAMES.library }))
  await settle()
}
const later = (send: () => void) =>
  act(async () => {
    send()
    await flush()
  })

describe('the list of the works with the filter of the wiki (B4)', () => {
  const OLD = '/synthetic/old'
  const NEW = '/synthetic/new'
  let stored: string
  let getWiki: FakeMethod<void, WikiState | Failed>
  let saveWiki: FakeMethod<string | null, WikiState | NotSaved | Unknown>
  beforeEach(() => {
    stored = OLD
    page.put(1)
    page.put(2)
    page.reader.library.recorded = new Set([id(1)])
    getWiki = new FakeMethod<void, WikiState | Failed>(() => ({
      ...{ status: 'unchecked', path: stored }
    }))
    saveWiki = new FakeMethod<string | null, WikiState | NotSaved | Unknown>(null)
  })
  /** The main process uses the new wiki from now on. */
  const store = () => {
    stored = NEW
    page.reader.library.recorded = new Set([id(2)])
  }
  /** The wiki A has the first work, and B the second. The save of B has no answer yet. */
  async function choose() {
    const unified = fakeUnified(
      {},
      { getWiki: () => getWiki.invoke(), saveWikiPath: saveWiki.invoke }
    )
    const { user } = await page.show('queued', {
      unified: unified.api,
      chooseLlmWikiVaultFolder: () => Promise.resolve({ canceled: false, path: NEW })
    })
    await user.selectOptions(
      within(page.region()).getByRole('combobox', { name: workListCopy.wiki }),
      WIKI_NAMES.recorded
    )
    await settle()
    expect(shownKeys()).toEqual([keyOf(1)])
    await openTab(user, 'connections')
    await user.click(screen.getByRole('button', { name: connectionsCopy.choose }))
    await settle()
    expect(saveWiki.count).toBe(1)
    return user
  }
  const saved = () => saveWiki.last.reply({ status: 'unchecked', path: NEW })

  it('has only works of the new wiki when the old list was there first', async () => {
    const user = await choose()
    await backToLibrary(user)
    expect(shownKeys()).toEqual([keyOf(1)])
    const { list } = page.reader.library
    const { auto } = list
    list.auto = null
    store()
    await later(saved)
    // The works of the old wiki are no results any more, also before the new list is there.
    expect(shownKeys()).toEqual([])
    list.auto = auto
    await later(() => void list.last.reply(auto!(list.last.args) as Reply<LibraryPage>))
    expect(shownKeys()).toEqual([keyOf(2)])
  })

  it('has only works of the new wiki when the old list comes later', async () => {
    const user = await choose()
    const { list } = page.reader.library
    const { auto } = list
    list.auto = null
    await backToLibrary(user)
    const late = list.last
    const old = auto!(late.args) as Reply<LibraryPage>
    store()
    list.auto = auto
    await later(saved)
    expect(shownKeys()).toEqual([keyOf(2)])
    await later(() => late.reply(old))
    expect(shownKeys()).toEqual([keyOf(2)])
  })

  it('has no works of the old wiki when the new list cannot be read', async () => {
    const user = await choose()
    await backToLibrary(user)
    store()
    page.reader.library.list.auto = refuse
    await later(saved)
    expect(shownKeys()).toEqual([])
    expect(page.button(workListCopy.retry)).toBeVisible()
  })

  it.each([
    ['at once', true],
    ['later, with the button', false]
  ])('follows a save without an answer, which was read %s', async (_name, isRead) => {
    const user = await choose()
    if (isRead) await backToLibrary(user)
    else getWiki.auto = () => ({ status: 'failed' })
    store()
    await later(() => saveWiki.last.fail())
    if (!isRead) {
      getWiki.auto = () => ({ status: 'unchecked', path: stored })
      const [again] = screen.getAllByRole('button', { name: connectionsCopy.retry })
      await user.click(again!)
      await backToLibrary(user)
    }
    expect(shownKeys()).toEqual([keyOf(2)])
    expect(saveWiki.count).toBe(1)
  })

  it('keeps the works and their place when nothing was saved', async () => {
    const user = await choose()
    await backToLibrary(user)
    const { length } = lists()
    await later(() => saveWiki.last.reply({ status: 'not-saved' }))
    expect(lists()).toHaveLength(length)
    expect(shownKeys()).toEqual([keyOf(1)])
  })
})

describe('the place in a list when the wiki is another one (B4)', () => {
  const [OLD, NEW] = ['/synthetic/old', '/synthetic/new']
  const range = (from: number, to: number) =>
    new Set(Array.from({ length: to - from + 1 }, (_, index) => id(from + index)))
  const filter = () => within(page.region()).getByRole('combobox', { name: workListCopy.wiki })
  const field = () => screen.queryByRole('textbox', { name: detailCopy.notes.field })
  const openNotes = async (user: UserEvent) => {
    await user.click(page.title(1))
    await settle()
    await user.click(screen.getByRole('tab', { name: /^摘记/u }))
  }

  /** Two pages of the old wiki, with a draft for the first work. The answer to the save waits. */
  async function openSecondPage() {
    page.fill(60)
    page.reader.library.put(keyOf(1), {
      versions: [versionOf('arxiv:2612.00001v1', { saved: true })]
    })
    page.reader.library.recorded = range(1, 52)
    const saveWiki = new FakeMethod<string | null, WikiState | NotSaved | Unknown>(null)
    const unified = fakeUnified(
      {},
      {
        getWiki: () => Promise.resolve({ status: 'unchecked', path: OLD }),
        saveWikiPath: saveWiki.invoke
      }
    )
    const { user } = await page.show('queued', {
      unified: unified.api,
      chooseLlmWikiVaultFolder: () => Promise.resolve({ canceled: false, path: NEW })
    })
    await user.selectOptions(filter(), WIKI_NAMES.recorded)
    await settle()
    await user.click(page.button(workListCopy.more(50)))
    await settle()
    await openNotes(user)
    await user.type(field()!, 'draft')
    await openTab(user, 'connections')
    await user.click(screen.getByRole('button', { name: connectionsCopy.choose }))
    await settle()
    await backToLibrary(user)
    expect(shownKeys()).toHaveLength(52)
    const scroller = page.region().querySelector('.tr-work-scroll')!
    scroller.scrollTop = 96
    const change = (recorded: ReadonlySet<string>) =>
      later(() => {
        page.reader.library.recorded = recorded
        saveWiki.last.reply({ status: 'unchecked', path: NEW })
      })
    return { user, scroller, change }
  }

  it('stays with both pages, the filter and the reader', async () => {
    const { scroller, change } = await openSecondPage()
    await change(range(1, 52))
    expect(shownKeys()).toHaveLength(52)
    expect(scroller.scrollTop).toBe(96)
    expect(filter()).toHaveValue('recorded')
    expect(page.current()).toBe(keyOf(1))
    expect(field()).toHaveValue('draft')
  })

  it('keeps the reader of a work that the new wiki does not have, but not its row', async () => {
    const { user, scroller, change } = await openSecondPage()
    await change(range(2, 60))
    expect(field()).toHaveValue('draft')
    // Two pages as before, and no row that only the old wiki has.
    expect(shownKeys()).toEqual(Array.from({ length: 59 }, (_, index) => keyOf(index + 2)))
    expect(scroller.scrollTop).toBe(96)
    // The user changes the filter: now it is a list of its own again.
    await user.selectOptions(filter(), WIKI_NAMES.other)
    await settle()
    expect(shownKeys()).toEqual([keyOf(1)])
    expect(scroller.scrollTop).toBe(0)
    await user.selectOptions(filter(), WIKI_NAMES.recorded)
    await settle()
    expect(page.pane()).toBeNull()
  })

  it('stays also when the new list is read only at the second try', async () => {
    const { user, scroller, change } = await openSecondPage()
    const { list } = page.reader.library
    const { auto } = list
    list.auto = refuse
    await change(range(1, 52))
    expect(shownKeys()).toEqual([])
    expect(field()).toHaveValue('draft')
    list.auto = auto
    await user.click(page.button(workListCopy.retry))
    await settle()
    expect(shownKeys()).toHaveLength(52)
    expect(scroller.scrollTop).toBe(96)
  })
})

describe('the editions of an open work (B6)', () => {
  const ENTRY = '在这一期入选'
  const relations = () => page.pane()!.textContent ?? ''
  const work = () => page.reader.library.work
  let stored: ReaderSettings
  const off = () =>
    config({
      ...{ settings: stored, status: 'disabled', origin: 'disabled' },
      ...{ sourceScope: null, effectiveRoot: null }
    })
  const unavailable = () =>
    config({ settings: stored, status: 'unavailable', sourceScope: null, effectiveRoot: null })
  beforeEach(() => {
    stored = settings()
    page.put(1)
    setEditions(['2026-12-20'])
    page.reader.save.auto = null
  })
  const setEditions = (editions: string[]) =>
    page.reader.library.put(keyOf(1), {
      editions,
      versions: [versionOf('arxiv:2612.00001v1', { saved: true })]
    })

  async function openRelations() {
    const { user } = await page.show('queued')
    await user.click(page.title(1))
    await settle()
    await user.click(screen.getByRole('tab', { name: '关联' }))
    await settle()
    expect(relations()).toContain(ENTRY)
    return user
  }
  const stop = async (user: UserEvent) => {
    await openTab(user, 'reading')
    const { stop: name } = readingSettingsCopy
    await user.click(screen.getByRole('button', { name }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name }))
    await settle()
    expect(page.reader.save.count).toBe(1)
    await backToLibrary(user)
  }
  /** The main process has no reports any more. */
  const store = () => {
    stored = page.reader.save.last.args
    setEditions([])
    page.reader.config.auto = off
  }

  it.each([
    ['with an answer', () => page.reader.save.last.reply(off())],
    ['without an answer, when the settings were read again', () => page.reader.save.last.fail()]
  ])('go away when the reports were stopped, %s', async (_name, end) => {
    const user = await openRelations()
    await stop(user)
    const { count } = work()
    store()
    await later(end)
    expect(work().count).toBe(count + 1)
    expect(relations()).not.toContain(ENTRY)
  })

  it('go away also when the work cannot be read again', async () => {
    const user = await openRelations()
    await stop(user)
    store()
    work().auto = refuse
    await later(() => page.reader.save.last.reply(off()))
    expect(relations()).not.toContain(ENTRY)
  })

  const { daily } = readingSettingsCopy.switches
  const switchDailyOff = async (user: UserEvent) => {
    await openTab(user, 'reading')
    await user.click(screen.getByRole('switch', { name: daily.name }))
    await settle()
    await backToLibrary(user)
    expect(page.reader.save.last.args).toMatchObject({ enabled: true, daily: false })
    stored = page.reader.save.last.args
    work().auto = refuse
  }

  it.each([
    ['with an answer', false],
    ['without an answer, when the settings were read again', true]
  ])('go away when only the daily reports were switched off, %s', async (_name, isLost) => {
    const user = await openRelations()
    page.reader.config.auto = () => config({ settings: stored })
    await switchDailyOff(user)
    const { last } = page.reader.save
    await later(() => (isLost ? last.fail() : last.reply(config({ settings: stored }))))
    expect(relations()).not.toContain(ENTRY)
  })

  it('stay while nobody can read whether the daily reports are off', async () => {
    const user = await openRelations()
    page.reader.config.auto = () => config({ settings: settings() })
    await switchDailyOff(user)
    page.reader.config.auto = refuse
    await later(() => page.reader.save.last.fail())
    expect(relations()).toContain(ENTRY)
  })

  it('come back when the reports are used again', async () => {
    const user = await openRelations()
    await stop(user)
    store()
    await later(() => page.reader.save.last.reply(off()))
    await openTab(user, 'reading')
    await user.click(screen.getByRole('button', { name: readingSettingsCopy.resume }))
    await settle()
    await backToLibrary(user)
    expect(relations()).not.toContain(ENTRY)
    setEditions(['2026-12-20'])
    stored = settings()
    page.reader.config.auto = () => config()
    await later(() => page.reader.save.last.reply(config()))
    expect(relations()).toContain(ENTRY)
  })

  it.each([
    ['the folder is not there now', unavailable],
    ['the settings cannot be read now', refuse]
  ])('stay when %s', async (_name, answer) => {
    const user = await openRelations()
    const { count } = work()
    page.reader.config.auto = answer
    await openTab(user, 'reading')
    await backToLibrary(user)
    expect(relations()).toContain(ENTRY)
    expect(work().count).toBe(count)
  })
})

describe('the library follows its reports', () => {
  /** The number of times that everything of the library was read again. */
  async function setup() {
    const reader = new FakeReader()
    let stored = settings()
    let scope: string | null = SCOPE
    const answer = () =>
      config({ settings: stored, sourceScope: stored.enabled ? scope : null, status: 'ready' })
    reader.config.auto = answer
    reader.save.auto = (next) => {
      stored = next
      return answer()
    }
    const app = createServices(fakeApi(reader))
    app.today.start()
    app.readerSettings.open()
    await flush()
    const relist = () => app.library.getSnapshot().relist
    const first = relist()
    const save = async (change: Partial<ReaderSettings>) => {
      await app.readerSettings.save('item', change)
      await flush()
    }
    return {
      ...{ app, reader, save },
      times: () => relist() - first,
      setScope: (next: string | null) => (scope = next)
    }
  }

  it.each([
    ['daily', { daily: false }],
    ['format', { format: 'json' }],
    ['dailyDir', { dailyDir: 'Daily' }],
    ['enabled', { enabled: false }]
  ] as const)('is read again after a change of “%s”, also without an answer', async (_key, to) => {
    const { reader, save, times } = await setup()
    const { auto } = reader.save
    await save(to)
    expect(times()).toBe(1)
    reader.save.auto = (next) => {
      void auto!(next)
      return refuse()
    }
    await save(settings())
    expect(times()).toBe(2)
  })

  it.each([
    ['weekly', { weekly: false }],
    ['weeklyDir', { weeklyDir: 'Weekly' }],
    ['notesDir', { notesDir: 'Notes' }],
    ['linkNotes', { linkNotes: false }],
    ['obsidian', { obsidian: true }]
  ] as const)('is not read again after a change of “%s”', async (_key, change) => {
    const { save, times } = await setup()
    await save(change)
    expect(times()).toBe(0)
  })

  it('is read again with another folder, and not while nobody can read it', async () => {
    const { app, reader, save, times, setScope } = await setup()
    const { auto } = reader.config
    reader.config.auto = refuse
    app.readerSettings.recheck()
    await flush()
    expect(times()).toBe(0)
    reader.config.auto = auto
    setScope(OTHER_SCOPE)
    await save({ root: '/synthetic/two' })
    expect(times()).toBe(1)
  })
})
