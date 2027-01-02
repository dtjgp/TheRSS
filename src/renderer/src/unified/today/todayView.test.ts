import { describe, expect, it } from 'vitest'
import { reportReaderResultSchema } from '../../../../shared/reportReader'
import { readerConfigSnapshotSchema } from '../../../../shared/readerWorkspace'
import { editionViewFor, isSameSource, setupViewFor, sourceMoved } from './todayView'
import {
  config,
  DATES,
  edition,
  failedEdition,
  OTHER_SCOPE,
  replacedConfig,
  report,
  SCOPE,
  settings,
  without
} from './today.testSupport'

const off = settings({ enabled: false, root: null })

describe('setupViewFor', () => {
  it('uses synthetic configurations that the real schema accepts', () => {
    for (const sample of [config(), replacedConfig()])
      expect(readerConfigSnapshotSchema.safeParse(sample).success).toBe(true)
  })

  it.each([
    [
      'off without an environment path',
      config({ settings: off, status: 'disabled', origin: 'disabled', sourceScope: null }),
      { reason: 'unconfigured', path: null, canChoose: true }
    ],
    [
      'no folder configured',
      config({ status: 'unconfigured', origin: 'unconfigured', sourceScope: null }),
      { reason: 'unconfigured', path: null, canChoose: true }
    ],
    [
      'off with an environment path',
      config({ settings: off, status: 'disabled', sourceScope: null, envOverridePath: '/env' }),
      { reason: 'environment', path: '/env', canChoose: false }
    ],
    [
      'unavailable folder',
      config({ status: 'unavailable', sourceScope: null }),
      { reason: 'unavailable', path: '/synthetic/vault', canChoose: true }
    ],
    [
      'unavailable environment folder',
      config({ status: 'unavailable', sourceScope: null, envOverridePath: '/synthetic/vault' }),
      { reason: 'unavailable', path: '/synthetic/vault', canChoose: false }
    ],
    [
      'replaced folder',
      replacedConfig(),
      { reason: 'replaced', path: '/synthetic/vault', canChoose: true }
    ],
    [
      'replaced environment folder',
      { ...replacedConfig(), envOverridePath: '/synthetic/vault' },
      { reason: 'replaced', path: '/synthetic/vault', canChoose: false }
    ],
    [
      'daily turned off',
      config({ settings: settings({ daily: false }) }),
      { reason: 'daily-off', path: null, canChoose: false }
    ],
    ['failed configuration', null, { reason: 'config-error', path: null, canChoose: false }]
  ])('maps %s', (_name, snapshot, expected) => {
    expect(setupViewFor(snapshot)).toEqual({ phase: 'setup', ...expected })
  })

  it('returns no setup page only for a ready, enabled source with daily reports', () => {
    expect(setupViewFor(config())).toBeNull()
    expect(setupViewFor(config({ sourceScope: null }))).toMatchObject({ reason: 'unavailable' })
  })
})

describe('source checks', () => {
  it('accepts only a ready configuration with the same scope and daily reports', () => {
    expect(isSameSource(config(), SCOPE)).toBe(true)
    expect(isSameSource(config({ sourceScope: OTHER_SCOPE }), SCOPE)).toBe(false)
    expect(isSameSource(config({ status: 'unavailable' }), SCOPE)).toBe(false)
    expect(isSameSource(config({ settings: settings({ daily: false }) }), SCOPE)).toBe(false)
    expect(isSameSource(config({ settings: settings({ enabled: false }) }), SCOPE)).toBe(false)
    expect(isSameSource(null, SCOPE)).toBe(false)
  })

  it('treats another scope, a closed reader and closed daily reports as a moved source', () => {
    expect(sourceMoved(report(edition()), SCOPE)).toBe(false)
    expect(sourceMoved(report(edition(), { sourceScope: OTHER_SCOPE }), SCOPE)).toBe(true)
    expect(sourceMoved(report(null, { sourceScope: null }), SCOPE)).toBe(true)
    expect(sourceMoved(report(null, { readerEnabled: false }), SCOPE)).toBe(true)
    expect(sourceMoved(report(null, { sourceScope: null, moduleEnabled: false }), SCOPE)).toBe(true)
  })
})

describe('editionViewFor', () => {
  const read = (result: ReturnType<typeof edition> | null, extra = {}) =>
    editionViewFor({ result, date: null, dates: [], settings: settings(), ...extra })

  it.each(['completed', 'partial', 'no-results', 'no-source'] as const)(
    'shows a readable %s edition in the returned order',
    (status) => {
      const papers = status === 'completed' || status === 'partial' ? undefined : { papers: [] }
      const result = edition({ status, ...papers })
      expect(reportReaderResultSchema.safeParse(result).success).toBe(true)
      expect(read(result)).toEqual({ phase: 'edition', result, dates: result.dates })
    }
  )

  it.each(['missing', 'unavailable', 'invalid'] as const)(
    'maps %s to a code and keeps the selected date',
    (status) => {
      const view = read(failedEdition(status, { date: DATES[1] }), { date: DATES[1] })
      expect(view).toEqual({
        phase: 'failed',
        code: status,
        date: DATES[1],
        dates: [...DATES],
        format: 'auto',
        directories: ['Literatures/Digests/ArXiv_Daily']
      })
      expect(JSON.stringify(view)).not.toContain('English service detail')
    }
  )

  it.each(['auto', 'json', 'markdown'] as const)('reports an empty %s listing', (format) => {
    const empty = failedEdition('missing', { dates: [], date: null })
    expect(read(empty, { settings: settings({ format }), dates: [...DATES] })).toMatchObject({
      code: 'empty',
      date: null,
      dates: [],
      format
    })
  })

  it.each([
    ['custom', 'My/Daily', ['My/Daily']],
    ['current', null, ['Literatures/Digests/ArXiv_Daily']],
    ['legacy', null, ['Literature/Digests/ArXiv_Daily']],
    [undefined, null, ['Literatures/Digests/ArXiv_Daily', 'Literature/Digests/ArXiv_Daily']]
  ] as const)('names the searched folders for the %s layout', (layout, dailyDir, directories) => {
    const rest = without(failedEdition('missing', { dates: [], date: null }), 'layout')
    const result = layout ? { ...rest, layout } : rest
    expect(read(result, { settings: settings({ dailyDir }) })).toMatchObject({ directories })
  })

  it('names the weekly folders for a weekly page', () => {
    const missing = failedEdition('missing', { kind: 'weekly', dates: [], date: null })
    const rest = without(missing, 'layout')
    const directoriesOf = (result: typeof rest, weeklyDir: string | null = null) =>
      editionViewFor({
        kind: 'weekly',
        result,
        date: null,
        dates: [],
        settings: settings({ weeklyDir })
      })
    expect(directoriesOf(rest)).toMatchObject({
      code: 'empty',
      directories: ['Literatures/Digests/ArXiv_Weekly', 'Literature/Digests/ArXiv_Weekly']
    })
    expect(directoriesOf({ ...rest, layout: 'custom' }, 'My/Weekly')).toMatchObject({
      directories: ['My/Weekly']
    })
  })

  it('names no folder when a custom folder is no longer in the settings', () => {
    const result = failedEdition('missing', { dates: [], date: null, layout: 'custom' })
    expect(read(result)).toMatchObject({ directories: [] })
  })

  it('keeps the known dates when the folder could not be listed', () => {
    const view = read(failedEdition('unavailable', { dates: [], date: null }), {
      date: DATES[1],
      dates: [...DATES]
    })
    expect(view).toMatchObject({ code: 'unavailable', date: DATES[1], dates: [...DATES] })
  })

  it('never shows another date, another kind or a missing result', () => {
    const failed = { phase: 'failed', code: 'request-failed', directories: [] }
    expect(read(edition(), { date: DATES[1] })).toMatchObject({ ...failed, date: DATES[1] })
    expect(read(edition({ kind: 'weekly' }))).toMatchObject(failed)
    expect(read(null, { date: DATES[2], dates: [...DATES] })).toMatchObject({
      ...failed,
      date: DATES[2],
      dates: [...DATES]
    })
  })
})
