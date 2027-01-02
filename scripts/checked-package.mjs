/**
 * For checks of the package that will be installed: it is the one with the expected fingerprint,
 * and it is the same one afterwards. Nothing here starts an application.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { bundleFingerprint } from './local-beta-installer.mjs'

const BINDING = 'out/native-fsat/therss-fsat.node'
export const unpackedBinding = (bundle) =>
  join(bundle, 'Contents/Resources/app.asar.unpacked', BINDING)

/**
 * `--package` and `--expect` belong together and name a finished package. Without them the check
 * packages a built project itself, and `--input` and `--fsat` say which one.
 */
export function packageCheckArguments(given, project) {
  const { values } = parseArgs({
    args: [...given],
    options: {
      package: { type: 'string' },
      expect: { type: 'string' },
      input: { type: 'string' },
      fsat: { type: 'string' },
      keep: { type: 'boolean', default: false }
    }
  })
  const { expect, fsat, input, keep } = values
  if (values.package === undefined && expect === undefined)
    return {
      input: resolve(input ?? project),
      fsat: resolve(fsat ?? join(project, BINDING)),
      keep
    }
  if (input !== undefined || fsat !== undefined)
    throw new Error('--input and --fsat are for a package that this check makes itself')
  if (!values.package || !/^[0-9a-f]{64}$/u.test(expect ?? ''))
    throw new Error('Use --package=<TheRSS.app> together with --expect=<fingerprint>')
  return { bundle: resolve(values.package), expected: expect, keep }
}

/** Runs the check only for the expected package, and then looks again, also after a failure. */
export async function withUnchangedPackage({ bundle, expected }, run) {
  const before = await bundleFingerprint(bundle)
  if (before !== expected)
    throw new Error(`The package has another fingerprint than the expected one: ${before}`)
  const problems = []
  let result
  try {
    result = await run()
  } catch (error) {
    problems.push(error)
  }
  try {
    const after = await bundleFingerprint(bundle)
    if (after !== expected) throw new Error(`The package was changed during the check: ${after}`)
  } catch (error) {
    problems.push(error)
  }
  if (problems.length > 1) throw new AggregateError(problems, problems.map(String).join('\n'))
  if (problems.length > 0) throw problems[0]
  return result
}

/** Copies the package into the disposable folder and changes only the binding of that copy. */
export function packageVariant({ bundle, folder, change }) {
  const copy = join(folder, 'TheRSS.app')
  if (existsSync(copy)) throw new Error(`The copy already exists: ${copy}`)
  execFileSync('/usr/bin/ditto', [bundle, copy])
  change(unpackedBinding(copy))
  return copy
}
