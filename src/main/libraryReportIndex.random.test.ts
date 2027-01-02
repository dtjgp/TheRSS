import { describe, expect, it, vi } from 'vitest'
import { work } from '../core/storage/library/lab.testSupport'
import type { ChangeResult, LibrarySearch, WorkRecord } from '../shared/library'
import { expectedHits } from './libraryReportIndex.model.testSupport'
import { PRIVATE_TEXT, openElsewhere } from './libraryReportIndex.testSupport'

import {
  DATES,
  FAILURES,
  PAPERS,
  RECENT,
  ReportWorld,
  type Name
} from './libraryReportIndex.world.testSupport'

/**
 * The index under random orders of the edits of two folders, the settings, other processes, late
 * reads, locks and restarts. The model below knows only the files and the settings. It uses none
 * of the rules of the index. Contract: M3_CONTRACT.md, section 9.8.
 */
const STEPS = 400
const SEEDS = [1, 2, 3, 4, 5, 6]
/** The folders of these seeds often have as many days as one list can name, or more. */
const SHORT_SEEDS = [7, 8, 9, 10]
const SHORT = 6
const limit = vi.hoisted(() => ({ dates: 1_000 }))
vi.mock('../shared/reportReader', async (original) => ({
  ...(await original<typeof import('../shared/reportReader')>()),
  get REPORT_READER_MAX_DATES() {
    return limit.dates
  }
}))
class World extends ReportWorld {
  // ---------- The checks

  /** Only an open folder can appear, and only through a source that is open at this moment. */
  checkReplies(replies: readonly unknown[], allowed: ReadonlySet<Name>): void {
    const text = JSON.stringify(replies)
    expect(text).not.toContain(PRIVATE_TEXT)
    for (const [, name] of text.matchAll(/why (east|west) Needle/gu)) {
      this.count('a reason in a reply')
      expect([...allowed]).toContain(name)
    }
    for (const reply of replies) {
      for (const { hits } of (reply as LibrarySearch | null)?.groups ?? [])
        for (const hit of hits) {
          if (hit.kind !== 'work' || !hit.found.some(({ group }) => group === 'daily')) continue
          expect(allowed.size).toBeGreaterThan(0)
          // The daily index has the first word about a title.
          expect([...allowed]).toContain(hit.entry.title?.text.split(' ')[0])
        }
      for (const date of (reply as WorkRecord | null)?.editions ?? [])
        expect([...allowed].some((name) => this.folders[name].known.has(date))).toBe(true)
    }
  }
  async look(change?: () => void, isKnownGone = false): Promise<void> {
    const before = this.isOn ? [this.open] : []
    const search = this.service.search(this.random.pick(['Needle', 'east', 'west', '2612']))
    change?.()
    const found = await this.finish(search)
    const { state, done, total } = found.index
    if (state === 'done') expect(done).toBe(total)
    if (state === 'none') expect([done, total]).toEqual([0, 0])
    this.count(`state ${state}`)
    // A folder that was moved away in this process can still be the confirmed one.
    const allowed = new Set<Name>(this.isOn && !isKnownGone ? [this.open] : [])
    this.checkReplies([found], change ? new Set([...allowed, ...before]) : allowed)
    const id = this.random.pick(PAPERS)
    const record = (await this.service.library.call('work', [work(id)])).value
    const list = { type: 'all', view: 'saved', wiki: 'all', cursor: null }
    this.checkReplies([record, (await this.service.library.call('list', [list])).value], allowed)
  }

  /** A title comes from a folder that was open since the work exists, and never changes. */
  checkTitles(): void {
    for (const row of this.lab.rows('SELECT arxiv_id, fallback_title FROM library_work')) {
      const id = String(row['arxiv_id'])
      const title = row['fallback_title']
      const known = this.titles.get(id)
      if (known !== undefined) expect(title).toBe(known)
      else if (title !== null) {
        this.count('a new title')
        expect([...(this.openSince.get(id) ?? [])]).toContain(String(title).split(' ')[0])
        this.titles.set(id, String(title))
      }
    }
  }

  /** Nothing older replaces what a later read has seen, and the state says what was damaged. */
  checkReads(): void {
    const reads = this.answered.reads
      .filter(({ config }) => config === this.config)
      .sort((one, other) => one.order - other.order)
    const list = reads.at(-1)?.days
    const isSure = this.isOn && !this.isBehind && reads.every(({ days }) => days !== null)
    if (!isSure || !list) return
    if (this.answered.isInDoubt(this.config) || this.answered.isUnlisted(this.config))
      return expect(this.app.index.progress.state).toBe('failed')
    this.count('a comparison with the reads')
    const damaged = list.filter((date) => {
      const last = this.answered.last(this.config, date)
      if (!last) return false
      if (last.rows !== null) expect(this.stored(date)).toEqual(last.rows)
      return last.rows === null
    })
    expect(this.app.index.progress).toEqual({
      state: damaged.length === 0 ? 'done' : 'failed',
      done: list.length - damaged.length,
      total: list.length
    })
    const editions = this.app.editionRows().map(({ edition_date: date }) => String(date))
    if (list.length < limit.dates)
      expect(editions.filter((date) => !list.includes(date))).toEqual([])
  }

  /** The end of all work: the index is what the open folder has on the disk. */
  async checkEnd(end?: 'run' | 'pages'): Promise<void> {
    // Settings of another process are seen only at the next use, and there may have been none yet.
    this.app.index.check()
    await this.calm()
    this.checkReads()
    const { gone, days } = this.folders[this.open]
    const isByRun = end ? end === 'run' : this.random.chance(0.5)
    if (isByRun) this.app.index.retry()
    // Without a new run, the pages alone bring the index up to date.
    else {
      await this.look()
      for (const date of days.size > 0 ? DATES[this.open] : [undefined]) this.readPage(date)
    }
    await this.calm()
    // Another program can have added papers since the last read.
    await this.service.library.call('open', [false])
    this.last.push(isByRun ? 'by a run' : 'by the pages')
    this.count(`end by ${isByRun ? 'a run' : 'the pages'}, ${this.isOn ? gone : 'closed'}`)
    const { progress } = this.app.index
    if (!this.isOn) {
      expect(progress).toEqual({ state: 'none', done: 0, total: 0 })
      expect(this.app.editionRows()).toEqual([])
    } else if (gone === 'root') {
      expect(progress).toEqual({ state: 'failed', done: 0, total: 0 })
    } else if (gone === 'reports') {
      expect(progress.state).toBe('failed')
    } else {
      const { listed } = this
      const readable = listed.filter((date) => days.get(date))
      // A run reads an older day again only when a page opens it, so it can miss this damage.
      const missed = listed.filter(
        (date, index) => isByRun && index >= RECENT && !readable.includes(date)
      )
      expect(progress.total).toBe(listed.length)
      expect(progress.done).toBeGreaterThanOrEqual(readable.length)
      expect(progress.done).toBeLessThanOrEqual(readable.length + missed.length)
      expect(progress.state).toBe(progress.done === progress.total ? 'done' : 'failed')
      const isSure = (date: string) => !isByRun || listed.indexOf(date) < RECENT
      const stored = this.stored()
      const onDisk = readable.flatMap((date) =>
        [...(days.get(date) ?? [])].map(([id, title]) => `${date} ${id} ${title}`)
      )
      const of = (texts: readonly string[], isWanted: (date: string) => boolean) =>
        texts.filter((text) => isWanted(text.slice(0, 10)))
      const isReadable = (date: string) => readable.includes(date)
      expect(of(stored, (date) => isReadable(date) && isSure(date))).toEqual(
        of(onDisk, isSure).sort()
      )
      // A deleted day has no rows, and those of a damaged one say so.
      const editions = this.app.editionRows()
      if (listed.length < limit.dates)
        expect(editions.filter(({ edition_date: date }) => !days.has(String(date)))).toEqual([])
      for (const { edition_date: date, status } of editions)
        if (
          listed.includes(String(date)) &&
          !isReadable(String(date)) &&
          !missed.includes(String(date))
        )
          expect(status).toBe('stale')
      // A row whose file cannot be read any more gives no title.
      const inIndex = new Set(of(stored, isReadable).map((text) => text.split(' ')[1]))
      this.checkTitles()
      for (const id of this.works) if (inIndex.has(id)) expect(this.titles.get(id)).toBeDefined()
      if (!this.overlap) this.checkDisk(listed)
      // Only the pages have read every day since the last change on the disk.
      if (!isByRun) {
        await this.checkOrigins()
        await this.checkAll()
      }
    }
    this.checkTitles()
    // The run or a page has seen that the root is gone. Nothing confirms the rows now.
    await this.look(undefined, gone === 'root')
    if (gone === 'nothing' && this.isOn) this.isBehind = false
  }

  /**
   * What the search shows of a paper that only a report has is what a save stores, and a save at
   * once always works. Nothing is known about the state of the index here, so no step skips it.
   */
  async checkHits(
    query = this.random.pick(['Needle', 'east', 'west', '2612'])
  ): Promise<readonly { readonly date: string; readonly title: string | undefined }[]> {
    let shown: { date: string; title: string | undefined }[] = []
    const at = this.random.pick([0, 1, 2, 3])
    const [name, stored] = await this.finish(
      this.service.search(query, 'daily').then(async ({ groups }) => {
        this.checkSeen(groups)
        const hits = groups.flatMap((group) =>
          group.hits.flatMap((hit) =>
            hit.kind === 'work' && hit.origin.kind === 'report'
              ? [{ entry: hit.entry, origin: hit.origin }]
              : []
          )
        )
        shown = hits.map(({ entry, origin }) => ({ date: origin.date, title: entry.title?.text }))
        const hit = hits[at % Math.max(hits.length, 1)]
        if (!hit) return [null, null]
        const { key } = hit.entry.state
        const change = { kind: 'mark', key, origin: hit.origin, mark: 'saved', value: true }
        // All of them start in the turn of the reply, before any other read can end.
        const isLocked = this.isLocked
        const [reply, ...places] = await Promise.all([
          isLocked ? null : this.service.library.call('change', [{ ...change, by: 'user' }]),
          ...hits.map(({ origin }) => this.app.editions.verify(origin))
        ])
        expect(places.map((place) => [place?.arxivId, place?.title])).toEqual(
          hits.map(({ entry }) => [entry.arxivId, entry.title?.text])
        )
        // Nothing can be stored while another program holds the database.
        if (reply === null) return [null, null]
        expect((reply.value as ChangeResult).result).toBe('done')
        this.count('a hit that can be saved')
        const saved = this.titleOf(hit.entry.arxivId!)
        this.forget(hit.entry.arxivId!)
        return [hit.entry.title?.text, saved]
      })
    )
    expect(stored).toEqual(name)
    return shown
  }

  /** The files and the works alone say where each hit comes from. Its own origin is not asked. */
  checkSeen(groups: LibrarySearch['groups']): void {
    for (const hit of groups.flatMap(({ hits }) => hits)) {
      const id = hit.kind === 'work' ? hit.entry.arxivId : null
      if (hit.kind !== 'work' || id === null || this.works.has(id)) continue
      expect(hit.origin.kind).toBe('report')
      const { date, title } = hit.entry
      const isSeen = this.answered.allows(this.config, date ?? '', id, title?.text ?? '')
      expect([id, date, title?.text, isSeen]).toEqual([id, date, title?.text, true])
    }
  }

  /** After the pages have read every day, the search shows exactly the papers of the files. */
  async checkAll(): Promise<void> {
    const { gone, days } = this.folders[this.open]
    if (!this.isOn || gone !== 'nothing') return
    this.app.index.check()
    await this.calm()
    for (const date of DATES[this.open]) this.readPage(date)
    await this.calm()
    const { groups } = await this.finish(this.service.search('Needle', 'daily'))
    const hits = groups
      .flatMap(({ hits }) => hits)
      .flatMap((hit) => (hit.kind === 'work' ? [hit] : []))
      .filter(({ entry }) => !this.works.has(entry.arxivId ?? ''))
      .sort((one, other) => (String(one.entry.arxivId) < String(other.entry.arxivId) ? -1 : 1))
    const expected = expectedHits(days, this.works, limit.dates)
    expect(
      hits.map(({ entry }) => ({ date: entry.date, id: entry.arxivId, title: entry.title?.text }))
    ).toEqual(expected)
    // Each of them can be saved, and has the title that was shown.
    for (const { entry, origin } of hits) {
      const { key } = entry.state
      const change = { kind: 'mark', key, origin, mark: 'saved', value: true, by: 'user' }
      const reply = await this.finish(this.service.library.call('change', [change]))
      expect((reply.value as ChangeResult).result).toBe('done')
      expect(this.titleOf(entry.arxivId!)).toBe(entry.title?.text)
      this.forget(entry.arxivId!)
      this.count('each hit saved')
    }
  }
  titleOf(id: string): unknown {
    const [row] = this.lab.rows('SELECT fallback_title FROM library_work WHERE arxiv_id = ?', id)
    return row?.['fallback_title']
  }
  /** The world has no work of this paper, so that it stays one of the report alone. */
  forget(id: string): void {
    for (const table of ['library_reader', 'reader_paper_state', 'library_work'])
      this.lab.sql(`DELETE FROM ${table} WHERE arxiv_id = ?`, id)
  }

  /** Every paper that the search offers can be written. */
  async checkOrigins(): Promise<void> {
    const { groups } = await this.finish(this.service.search('Needle', 'daily'))
    for (const { hits } of groups)
      for (const hit of hits) {
        if (hit.kind !== 'work') continue
        if (hit.origin.kind === 'work') expect([...this.works]).toContain(hit.entry.arxivId)
        if (hit.origin.kind !== 'report') continue
        this.count('an origin of a report')
        expect(await this.finish(this.app.editions.verify(hit.origin))).not.toBeNull()
      }
  }

  /** A page that has read the day, and gets its answer only from the returned function. */
  async holdPage(date: string): Promise<(() => void) | undefined> {
    await this.calm()
    await this.bringBack(this.open)
    this.isNextLate = true
    this.readPage(date)
    while (this.late.length === 0 && this.pages.size > 0)
      await new Promise((next) => setImmediate(next))
    this.isNextLate = false
    // In the queue every other read waits for it, so it answers as soon as one is asked for.
    return this.overlap ? this.late.pop() : undefined
  }

  async step(): Promise<void> {
    const { random } = this
    const name = random.pick(['east', 'west'] as const)
    const date = random.pick(DATES[name])
    const ownDate = random.pick(DATES[this.open])
    const operations: Record<string, () => void | Promise<void>> = {
      write: () => this.writeDay(name, date),
      rewrite: () => this.writeDay(this.open, ownDate),
      damage: () => this.damageDay(this.open, ownDate),
      delete: () => this.deleteDay(name, date),
      'delete all': async () => {
        for (const day of [...this.folders[this.open].days.keys()])
          await this.deleteDay(this.open, day)
      },
      away: () => this.moveAway(this.open, random.pick(['reports', 'root'])),
      back: () => this.bringBack(name),
      'change here': async () => {
        await this.finish(this.app.save(this.choose({ open: name, isOn: random.chance(0.85) })))
      },
      'change elsewhere': () =>
        openElsewhere(this.app, this.choose({ open: name, isOn: random.chance(0.85) })),
      'change during a search': () =>
        this.look(() => openElsewhere(this.app, this.choose({ open: name }))),
      page: () => this.readPage(random.chance(0.3) ? undefined : ownDate),
      'page and change': async () => {
        this.readPage(ownDate)
        await new Promise((next) => setTimeout(next, 2))
        if (random.chance(0.5)) await this.writeDay(this.open, ownDate)
        else await this.deleteDay(this.open, ownDate)
        this.readPage(ownDate)
      },
      // The first page has started when the file changes, and the last one has perhaps read it.
      'pages around a change': async () => {
        await this.calm()
        await this.bringBack(this.open)
        const count = this.answered.reads.length
        let go = () => {}
        this.nextStart = new Promise<void>((next) => (go = next))
        this.readPage(ownDate)
        this.isNextLate = random.chance(0.5)
        this.readPage(ownDate)
        this.readPage(ownDate)
        // Without a queue the later ones would have read the file by then.
        const { reads } = this.answered
        const isRead = () => reads.length > count && reads.slice(count).every(({ days }) => days)
        for (let turn = 0; turn < 300 && !isRead(); turn += 1)
          await new Promise((next) => setImmediate(next))
        if (random.chance(0.5)) await this.damageDay(this.open, ownDate)
        else await this.writeDay(this.open, ownDate)
        this.isNextLate = false
        this.nextStart = null
        go()
        await this.calm()
        // Whoever read last, the index has the file that is there now.
        const isListed = this.listed.includes(ownDate)
        if (!this.overlap && this.isOn && isListed && !this.isUnopened(ownDate)) {
          this.checkDay(ownDate)
          this.count('pages around a change')
        }
      },
      'a page without a result': async () => {
        await this.calm()
        this.nextFailure = random.pick(FAILURES)
        const asked = random.chance(0.4) ? undefined : ownDate
        await this.finish(this.app.daily(asked).catch(() => undefined))
        this.nextFailure = null
        await this.checkHits()
        // The run that has to confirm the newest day has an error too.
        if (!asked && random.chance(0.3)) this.nextFailure = random.pick(FAILURES)
        if (random.chance(0.5)) await this.finish(this.app.index.settled())
        this.nextFailure = null
      },
      'a run without a result': async () => {
        await this.calm()
        this.nextFailure = random.pick(FAILURES)
        this.app.index.retry()
        await this.finish(this.app.index.settled())
        this.nextFailure = null
        if (random.chance(0.5)) this.readPage(ownDate)
      },
      answer: () => this.answerOne(),
      'wait a moment': () => new Promise((next) => setTimeout(next, 2)),
      'read under a lock': async () => {
        this.lock(99)
        try {
          await this.finish(this.app.daily(ownDate).catch(() => undefined))
        } finally {
          this.unlock()
        }
      },
      'read damage under a lock': async () => {
        await this.calm()
        await this.damageDay(this.open, ownDate)
        this.lock(99)
        try {
          await this.finish(this.app.daily(ownDate).catch(() => undefined))
          // The result waits for the lock, and says already that the rows are out of date.
          const shown = await this.checkHits()
          expect(shown.filter(({ date }) => date === ownDate)).toEqual([])
          this.count('hidden: damaged under a lock')
        } finally {
          this.unlock()
        }
      },
      'index elsewhere': () => this.indexElsewhere(),
      'edit and index elsewhere': async () => {
        await this.calm()
        const { progress } = this.app.index
        const hasDay = progress.state === 'done' && Boolean(this.app.index.ticketOf(ownDate))
        await this.writeDay(this.open, ownDate)
        await this.indexElsewhere()
        if (!this.isOn) return
        const titles = [...(this.folders[this.open].days.get(ownDate) ?? [])]
        // The list of a full folder does not name its oldest days.
        const listed = [...this.folders[this.open].days.keys()].sort().reverse()
        if (!listed.slice(0, limit.dates).includes(ownDate)) return
        const [id, title] = titles.find(([paper]) => !this.works.has(paper)) ?? []
        // The other process reads an older day again only when a page opens it.
        if (!title || !this.stored(ownDate).includes(`${ownDate} ${id} ${title}`)) return
        // A row that this process did not read itself is hidden first, and then read again.
        const before = await this.checkHits(title)
        if (before.length === 0) this.count('hidden: another edition')
        // A new day is found by the next read, as every new file, and so is one after an error.
        if (!hasDay) this.readPage(ownDate)
        await this.calm()
        expect(await this.checkHits(title)).toContainEqual({ date: ownDate, title })
        this.count('shown: another edition')
      },
      // A newer answer about the day cannot be stored, and the older one comes after the lock.
      'overtake under a lock': async () => {
        const answer = await this.holdPage(ownDate)
        const isDeleted = random.chance(0.5)
        if (isDeleted) await this.deleteDay(this.open, ownDate)
        else await this.writeDay(this.open, ownDate)
        this.lock(99)
        this.isCalm = true
        const others = DATES[this.open].filter((other) => other !== ownDate)
        this.app.pause.mockImplementationOnce(async () => {
          // The run waits for the database, which is free now. The old answer comes first.
          this.unlock()
          if (isDeleted) await this.writeDay(this.open, ownDate)
          answer?.()
          await new Promise((next) => setTimeout(next, 5))
          return undefined
        })
        try {
          await this.finish(
            this.app.daily(isDeleted ? random.pick(others) : ownDate).catch(() => undefined)
          )
          await this.checkHits()
          await this.finish(this.app.index.settled())
        } finally {
          this.unlock()
          answer?.()
          await this.calm()
        }
        this.count('overtaken under a lock')
        await this.checkHits()
        await this.checkAll()
      },
      // The folder is gone when the old answer comes. It may not leave a title.
      'answer without a folder': async () => {
        const answer = await this.holdPage(ownDate)
        const { days } = this.folders[this.open]
        const [id] = [...(days.get(ownDate) ?? [])].find(([paper]) => !this.works.has(paper)) ?? []
        await this.moveAway(this.open, 'reports')
        this.isCalm = true
        await this.finish(this.app.daily().catch(() => undefined))
        await this.finish(this.app.index.settled())
        this.isCalm = false
        if (id !== undefined && this.isOn) {
          this.addPaper(id)
          await this.service.library.call('open', [false])
          answer?.()
          await this.calm()
          expect(this.titleOf(id)).toBeNull()
          this.count('no title without a folder')
          await this.bringBack(this.open)
          await this.checkAll()
          const isListed = expectedHits(days, new Set(), limit.dates).some((hit) => hit.id === id)
          if (isListed) expect(this.titleOf(id)).not.toBeNull()
        } else answer?.()
        await this.calm()
      },
      // A read of the old file answers only after the date was away and came back.
      'away and back': async () => {
        const answer = await this.holdPage(ownDate)
        const others = DATES[this.open].filter((other) => other !== ownDate)
        await this.deleteDay(this.open, ownDate)
        this.readPage(random.pick(others))
        await this.checkHits()
        await this.writeDay(this.open, ownDate)
        this.readPage(random.pick(others))
        await this.checkHits()
        answer?.()
      },
      vanish: async () => {
        await this.moveAway(this.open, random.pick(['reports', 'root']))
        await this.checkHits()
        await this.finish(this.app.daily(random.chance(0.5) ? undefined : ownDate))
        // This read has seen it, although an older one can still answer.
        if (this.late.length === 0) {
          expect(await this.checkHits()).toEqual([])
          this.count('hidden: no folder')
        }
      },
      'vanish under a lock': async () => {
        await this.calm()
        await this.moveAway(this.open, 'reports')
        this.lock(99)
        try {
          await this.finish(this.app.daily().catch(() => undefined))
          expect(await this.checkHits()).toEqual([])
        } finally {
          this.unlock()
        }
      },
      'run under a lock': async () => {
        await this.calm()
        this.lock(random.pick([1, 2, 99]))
        try {
          this.app.index.retry()
          await this.finish(this.app.index.settled())
        } finally {
          this.unlock()
        }
      },
      retry: () => this.app.index.retry(),
      paper: () => {
        const id = random.pick(PAPERS)
        if (!this.works.has(id)) this.addPaper(id)
      },
      look: () => this.look(),
      // The answer to a page comes after a later page has seen another content of the disk.
      overtake: async () => {
        await this.calm()
        await this.bringBack(this.open)
        this.isNextLate = true
        this.readPage(ownDate)
        // Exactly this page is late. It ends without a read when no report is open.
        while (this.late.length === 0 && this.pages.size > 0)
          await new Promise((next) => setImmediate(next))
        this.isNextLate = false
        if (random.chance(0.5)) await this.writeDay(this.open, ownDate)
        else await this.deleteDay(this.open, ownDate)
        this.isCalm = true
        await this.finish(this.app.daily(random.chance(0.5) ? ownDate : undefined))
        await this.calm()
        this.checkReads()
      },
      'damage and repair': async () => {
        for (const isRepaired of [false, true]) {
          if (isRepaired) await this.writeDay(this.open, ownDate)
          else await this.damageDay(this.open, ownDate)
          this.readPage(ownDate)
          await this.calm()
          this.checkReads()
        }
      },
      restart: async () => {
        await this.calm()
        this.lab.restart()
        await this.launch()
        if (!this.isOn || this.folders[this.open].gone !== 'nothing' || random.chance(0.3)) return
        // The first search of a start reads the older days that it shows.
        await this.calm()
        await this.checkOrigins()
      },
      end: () => this.checkEnd()
    }
    const operation = random.pick(Object.keys(operations))
    this.count(operation)
    this.last.push(operation)
    await operations[operation]?.()
    this.checkTitles()
    await this.checkHits()
  }
}

/** Orders that the seeds seldom meet. The model must know them, or a seed fails by chance. */
describe('the model of the random orders', () => {
  const [old = ''] = DATES.east
  async function begin(): Promise<World> {
    limit.dates = 1_000
    const world = new World(0, () => limit.dates)
    world.isCalm = true
    await world.begin()
    await world.writeDay('east', DATES.east[6] ?? '')
    world.readPage()
    await world.calm()
    return world
  }
  const shown = (world: World) => {
    const { state, done, total } = world.app.index.progress
    return [state, done, total]
  }

  it('knows an older day that was away, and that another process has indexed', async () => {
    const world = await begin()
    await world.deleteDay('east', old)
    world.readPage(old)
    await world.calm()
    expect(shown(world)).toEqual(['done', 6, 6])
    await world.writeDay('east', old)
    await world.indexElsewhere()
    await world.checkEnd('run')
    expect(shown(world)).toEqual(['done', 7, 7])
    const papers = [...(world.folders.east.days.get(old) ?? [])]
    expect(world.stored(old)).toEqual(papers.map(([id, title]) => `${old} ${id} ${title}`).sort())
    world.checkReads()
  })

  it('knows a damaged older day that another process has read after its repair', async () => {
    const world = await begin()
    await world.damageDay('east', old)
    world.readPage(old)
    await world.calm()
    world.checkReads()
    expect(shown(world)).toEqual(['failed', 6, 7])
    // What this process knew of the days ends with the folder.
    await world.moveAway('east', 'root')
    world.readPage()
    await world.calm()
    await world.writeDay('east', old)
    await world.indexElsewhere()
    await world.checkEnd('run')
    expect(shown(world)).toEqual(['done', 7, 7])
    world.checkReads()
  })

  it('still expects a damaged older day that nobody has read again', async () => {
    const world = await begin()
    await world.damageDay('east', old)
    world.readPage(old)
    await world.calm()
    await world.indexElsewhere()
    await world.checkEnd('run')
    expect(shown(world)).toEqual(['failed', 6, 7])
    world.checkReads()
  })

  it.each([2, 3])('reads a day one after the other for %i pages', async (count) => {
    const world = await begin()
    let go = () => {}
    world.nextStart = new Promise<void>((next) => (go = next))
    const before = world.answered.reads.length
    world.isCalm = true
    const pages = Array.from({ length: count }, () => world.app.daily(old))
    for (let turn = 0; turn < 30; turn += 1) await new Promise((next) => setImmediate(next))
    // The first one has its number and did not open the folder yet. No other one has started.
    expect(world.answered.reads).toHaveLength(before)
    await world.damageDay('east', old)
    go()
    for (const { result } of await Promise.all(pages)) expect(result?.papers).toEqual([])
    await world.calm()
    expect(world.answered.reads.slice(before).map(({ date, rows }) => [date, rows])).toEqual(
      pages.map(() => [old, null])
    )
    expect(shown(world)).toEqual(['failed', 6, 7])
    world.checkReads()
    world.checkDisk(world.listed)
  })

  it('keeps the last known rows of an older day that changed and that nobody opened', async () => {
    const world = await begin()
    const before = world.stored(old)
    expect(world.isUnopened(old)).toBe(false)
    await world.damageDay('east', old)
    await world.checkEnd('run')
    // Section 9.8: an older day is read again when somebody opens it.
    expect(world.isUnopened(old)).toBe(true)
    expect([shown(world), world.stored(old)]).toEqual([['done', 7, 7], before])
    world.readPage(old)
    await world.calm()
    expect(world.isUnopened(old)).toBe(false)
    world.checkDisk(world.listed)
    expect(shown(world)).toEqual(['failed', 6, 7])
  })
})

describe('the index of the reports in random orders', () => {
  const seen = new Map<string, number>()
  const cases = [...SEEDS, ...SHORT_SEEDS].flatMap((seed) => [
    [seed, 'one after the other', STEPS] as const,
    [seed, 'at the same time', STEPS / 2] as const
  ])
  it.each(cases)(
    'is always that of the open folder (seed %i, reads %s, %i steps)',
    async (seed, order, steps) => {
      limit.dates = SHORT_SEEDS.includes(seed) ? SHORT : 1_000
      const world = new World(seed, () => limit.dates, order === 'at the same time')
      await world.begin()
      let step = 0
      try {
        for (; step < steps; step += 1) await world.step()
        await world.checkEnd()
      } catch (error) {
        throw new Error(
          `Seed ${seed}, ${order}, step ${step}: ${world.last.slice(-12).join(', ')}`,
          {
            cause: error
          }
        )
      } finally {
        world.unlock()
        await world.calm()
      }
      for (const [what, times] of world.seen) seen.set(what, (seen.get(what) ?? 0) + times)
    },
    60_000
  )

  it.each([
    'state running',
    'state done',
    'state failed',
    'state none',
    'a reason in a reply',
    'a new title',
    'an origin of a report',
    'a hit that can be saved',
    'each hit saved',
    'overtaken under a lock',
    'no title without a folder',
    'hidden: damaged under a lock',
    'hidden: another edition',
    'hidden: no folder',
    'shown: another edition',
    'a comparison with the reads',
    'pages around a change',
    'a named day takes too long',
    'a named day has an error',
    'a named day gives no result',
    'the newest day takes too long',
    'the newest day has an error',
    'the newest day gives no result',
    'the old rows of a damaged day',
    'the disk has a readable day',
    'the disk has a damaged day',
    'end by a run, nothing',
    'end by the pages, nothing'
  ])('has seen "%s"', (what) => expect(seen.get(what) ?? 0).toBeGreaterThan(0))
})
