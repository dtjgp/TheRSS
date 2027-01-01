import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { A, Lab } from './lab.testSupport'
import type { MigrationStep } from './migrate'

const P = '2612.00001'
const CHILD = join(import.meta.dirname, 'openChild.testSupport.ts')
const filled = () =>
  new Lab()
    .item('v1', { externalId: `${P}v1`, triage: 'saved' })
    .analysis('one', 'v1')
    .reader(A, P, { read: true, projects: ['Edge'], notes: ['X', 'X'] })
const backups = (lab: Lab): string[] =>
  readdirSync(join(lab.userData, 'backups')).filter((name) => name.endsWith('.sqlite'))
const recorded = (lab: Lab) => lab.rows('SELECT backup_name FROM library_meta')[0]?.['backup_name']

async function prepare(lab: Lab, ...killAfter: MigrationStep[]) {
  const child = spawn(process.execPath, ['--import', 'tsx', CHILD, lab.userData, ...killAfter], {
    stdio: ['pipe', 'pipe', 'inherit']
  })
  const ended = once(child, 'exit') as Promise<[number | null, NodeJS.Signals | null]>
  await once(child.stdout, 'data')
  return () => {
    child.stdin.end()
    return ended
  }
}

describe('D15: the process is killed during the first start', () => {
  const steps: readonly MigrationStep[] = [
    'locked',
    'checked',
    'backed-up',
    'created',
    'absorbed',
    'verified'
  ]
  it.each(steps)('after "%s" nothing is changed, and the next start succeeds', async (step) => {
    const lab = filled()
    const before = lab.oldRows()
    expect(await (await prepare(lab, step))()).toEqual([null, 'SIGKILL'])
    expect(lab.hasLibrary()).toBe(false)
    expect(lab.oldRows()).toBe(before)

    lab.restart()
    expect(lab.oldRows()).toBe(before)
    expect(lab.marks(P)).toBe('saved read')
    expect(lab.notes(P)).toEqual(['X', 'X'])
    // The backup of the killed attempt stays too.
    expect(backups(lab)).toContain(recorded(lab))
    expect(backups(lab)).toHaveLength(['locked', 'checked'].includes(step) ? 1 : 2)
  })

  it('after the commit the library stays, without a second migration or backup', async () => {
    const lab = filled()
    const before = lab.oldRows()
    expect(await (await prepare(lab, 'committed'))()).toEqual([null, 'SIGKILL'])
    const rows = lab.newRows()
    const backup = recorded(lab)
    expect(backups(lab)).toEqual([backup])

    lab.restart()
    expect([lab.newRows(), lab.oldRows(), backups(lab)]).toEqual([rows, before, [backup]])
  })
})

it('D16: two processes that start together migrate once and make one backup', async () => {
  const lab = filled()
  const starts = await Promise.all([prepare(lab), prepare(lab)])
  expect(await Promise.all(starts.map((start) => start()))).toEqual([
    [0, null],
    [0, null]
  ])
  expect(backups(lab)).toEqual([recorded(lab)])
  lab.restart()
  expect(lab.notes(P)).toEqual(['X', 'X'])
})
