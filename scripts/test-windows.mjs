/** The one answer to whether a test may show its windows. It has no effect when it is loaded. */
import { realpathSync } from 'node:fs'
import { basename, join } from 'node:path'

const TRIAL_SCRIPT = join(import.meta.dirname, 'trial-unified-ui.mjs')
const AGREED = 'ask the user, then THERSS_TEST_WINDOWS=visible'

// A person can inherit CI=false or CI=0, and each of them is a text that is not empty.
export const isBuildServer = ({ CI }) => /^(?:1|true)$/iu.test(CI ?? '')

export const mayShowWindows = (env) => isBuildServer(env) || env.THERSS_TEST_WINDOWS === 'visible'

export function refusedVariables(env, script = '') {
  if (env.THERSS_E2E_EXECUTABLE)
    return `THERSS_E2E_EXECUTABLE: a packaged application shows its windows: ${AGREED}`
  // The trial script removes this variable before it looks for Electron, and has a test for it.
  if (env.ELECTRON_OVERRIDE_DIST_PATH && script !== TRIAL_SCRIPT)
    return `ELECTRON_OVERRIDE_DIST_PATH: another Electron shows its windows. Remove it, or ${AGREED}`
  return null
}

export function quietExecutable(file, { electron, quiet }) {
  let real = file
  try {
    real = realpathSync(file)
  } catch {
    // A name from PATH, or nothing at all: then only the text can be judged.
  }
  if (real === electron || real === quiet) return quiet
  if (real.includes('.app/Contents/MacOS/') || basename(real).toLowerCase() === 'electron')
    throw new Error(`A quiet test cannot hide this application: ${file}. ${AGREED}`)
  return file
}
