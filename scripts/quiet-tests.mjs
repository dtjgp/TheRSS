/**
 * Quiet tests. After this module is loaded, every process that this one starts with the Electron of
 * the repository uses a copy of it instead, which nobody sees and which never takes the focus:
 * Playwright, a direct `spawn`, and the trial script with its guard. New tests need nothing.
 *
 *   THERSS_TEST_WINDOWS=visible npx playwright test …   shows the windows, only when the user agrees
 *
 * On a build server nobody is disturbed, so it uses the visible windows. Another Electron, or an
 * application that is not the one of the repository, is refused: see `test-windows.mjs`.
 * `npm run dev` and `npm run trial:unified` do not load this module.
 */
import { ChildProcess, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { argv, env, execPath, platform } from 'node:process'
import { mayShowWindows, quietExecutable, refusedVariables } from './test-windows.mjs'

const REPOSITORY = resolve(import.meta.dirname, '..')
const TRIAL_SCRIPT = join(REPOSITORY, 'scripts/trial-unified-ui.mjs')
const MAIN = join(import.meta.dirname, 'quiet-electron-main.cjs')
const require = createRequire(import.meta.url)

export const isQuiet = platform === 'darwin' && !mayShowWindows(env)

/** Makes the copy once for each version of Electron and of the script in it. It shares its blocks. */
function quietElectron(electron) {
  const version = require('electron/package.json').version
  const source = resolve(electron, '../../..')
  const digest = createHash('sha256')
    .update(readFileSync(MAIN))
    .update(readFileSync(import.meta.filename))
  const parent = join(REPOSITORY, 'node_modules/.cache/therss-quiet-electron')
  const directory = join(parent, `${version}-${digest.digest('hex').slice(0, 16)}`)
  const executable = join(directory, 'Electron.app/Contents/MacOS/Electron')
  if (existsSync(executable)) return executable

  mkdirSync(parent, { recursive: true })
  const draft = mkdtempSync(join(parent, 'draft-'))
  try {
    const bundle = join(draft, 'Electron.app')
    cpSync(source, bundle, {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE
    })
    execFileSync('/usr/bin/plutil', [
      ...['-insert', 'LSBackgroundOnly', '-bool', 'YES'],
      join(bundle, 'Contents/Info.plist')
    ])
    // The start script of Electron itself, so no argument and no variable of a test changes.
    const archive = join(bundle, 'Contents/Resources/default_app.asar')
    const files = join(draft, 'default_app')
    const asar = join(resolve(require.resolve('@electron/asar/package.json'), '..'), 'bin/asar.js')
    execFileSync(execPath, [asar, 'extract', archive, files])
    cpSync(MAIN, join(files, 'quiet.cjs'))
    const start = join(files, 'main.js')
    writeFileSync(start, `import './quiet.cjs';\n${readFileSync(start, 'utf8')}`)
    execFileSync(execPath, [asar, 'pack', files, archive])
    rmSync(files, { recursive: true })
    try {
      renameSync(draft, directory)
    } catch (error) {
      // Another process was faster with the same copy.
      if (!existsSync(executable)) throw error
    }
    return executable
  } finally {
    rmSync(draft, { recursive: true, force: true })
  }
}

if (isQuiet) {
  // Nothing here can hide another application than this Electron.
  const refused = refusedVariables(env, argv[1])
  if (refused) throw new Error(refused)
  // Not `require('electron')`: a trial test points its override variable to an empty folder.
  const directory = resolve(require.resolve('electron/package.json'), '..')
  const electron = realpathSync(
    join(directory, 'dist', readFileSync(join(directory, 'path.txt'), 'utf8').trim())
  )
  const quiet = quietElectron(electron)
  const { spawn } = ChildProcess.prototype
  // `spawn` and `execFile` both end here. `args[0]` is the name that `ps` shows, and it stays.
  ChildProcess.prototype.spawn = function (options) {
    const file = quietExecutable(options.file, { electron, quiet })
    if (file !== options.file) return spawn.call(this, { ...options, file })
    const [name, script, ...rest] = options.args ?? []
    if (options.file === execPath && script === TRIAL_SCRIPT)
      return spawn.call(this, {
        ...options,
        args: [name, '--import', import.meta.url, script, ...rest]
      })
    return spawn.call(this, options)
  }
}
