/**
 * TEMPORARY, for pull request 121; it is removed before the merge. Repeats the window test that
 * stopped twice on the build server, in turn with the 24-hour argument of the tests and without it.
 *
 *   node scripts/window-diagnosis.mjs alone|after <minutes>
 */
import { spawnSync } from 'node:child_process'
import console from 'node:console'
import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { argv, env, exit, execPath } from 'node:process'

const TARGET = 'e2e/unified-m4-flow.spec.ts:159'
// The tests that run directly before it in the complete run.
const BEFORE = [
  'e2e/unified-m3-update.spec.ts:499',
  'e2e/unified-m3-update.spec.ts:548',
  'e2e/unified-m4-flow.spec.ts:84'
]
const [, , mode, minutes] = argv
if (!['alone', 'after'].includes(mode) || !(Number(minutes) > 0)) {
  console.error('Usage: window-diagnosis.mjs alone|after <minutes>')
  exit(2)
}
const files = mode === 'alone' ? [TARGET] : [...BEFORE, TARGET]
const GROUPS = ['24-hour argument', 'system clock']
const counts = Object.fromEntries(GROUPS.map((group) => [group, { runs: 0, failed: 0, stuck: 0 }]))
const root = join('test-results', 'diagnosis', mode)
mkdirSync(root, { recursive: true })

const hasRecord = (folder) =>
  existsSync(folder) &&
  readdirSync(folder, { recursive: true }).some((name) => name.endsWith('processes.txt'))

const lines = []
const end = Date.now() + Number(minutes) * 60_000
for (let run = 0; Date.now() < end; run++) {
  // A B B A A B B A: neither group is always the first one.
  const group = GROUPS[Math.floor((run + 1) / 2) % 2]
  const output = join(root, `${String(run + 1).padStart(2, '0')}`)
  const start = Date.now()
  const { status } = spawnSync(
    execPath,
    [
      'node_modules/@playwright/test/cli.js',
      'test',
      '--reporter=list',
      `--output=${output}`,
      ...files
    ],
    {
      stdio: 'inherit',
      timeout: 6 * 60_000,
      env: { ...env, ...(group === 'system clock' ? { THERSS_E2E_SYSTEM_CLOCK: '1' } : {}) }
    }
  )
  const isStuck = hasRecord(output)
  const count = counts[group]
  count.runs += 1
  if (status !== 0) count.failed += 1
  if (isStuck) count.stuck += 1
  lines.push(
    `| ${run + 1} | ${group} | ${status === 0 ? 'passed' : 'failed'} | ${isStuck ? 'yes' : 'no'} | ${Math.round((Date.now() - start) / 1000)} s |`
  )
}
const summary = [
  `### Window diagnosis: ${mode}`,
  '',
  '| Group | Runs | Failed | Stuck |',
  '| --- | --- | --- | --- |',
  ...GROUPS.map((group) => {
    const { runs, failed, stuck } = counts[group]
    return `| ${group} | ${runs} | ${failed} | ${stuck} |`
  }),
  '',
  '| Run | Group | Result | Stuck | Time |',
  '| --- | --- | --- | --- | --- |',
  ...lines,
  ''
].join('\n')
console.log(summary)
writeFileSync(join(root, 'summary.md'), summary)
if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary)
