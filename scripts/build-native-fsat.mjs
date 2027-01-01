import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { arch, platform } from 'node:process'
import { fileURLToPath } from 'node:url'
import { log } from 'node:console'

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const output = join(project, 'out/native-fsat')
const target = join(output, 'therss-fsat.node')

function xcrun(...options) {
  return execFileSync('/usr/bin/xcrun', options, { encoding: 'utf8' }).trim()
}

function toolchain() {
  if (platform === 'linux') return { compiler: 'c++', flags: ['-shared', '-fPIC'] }
  return {
    compiler: xcrun('--find', 'clang++'),
    flags: [
      '-bundle',
      '-undefined',
      'dynamic_lookup',
      '-isysroot',
      xcrun('--sdk', 'macosx', '--show-sdk-path'),
      '-mmacosx-version-min=12.0',
      '-arch',
      arch === 'arm64' ? 'arm64' : 'x86_64'
    ]
  }
}

// A failed or unsupported build must leave no earlier binary behind.
rmSync(output, { recursive: true, force: true })

if (platform !== 'darwin' && platform !== 'linux') {
  log('Native fsat: unsupported platform, the binding stays unavailable.')
} else {
  const require = createRequire(import.meta.url)
  const headers = join(dirname(require.resolve('node-api-headers/package.json')), 'include')
  const { compiler, flags } = toolchain()
  const partial = `${target}.tmp`
  mkdirSync(output, { recursive: true })
  try {
    execFileSync(
      compiler,
      [
        '-std=c++17',
        '-O2',
        '-Wall',
        '-Wextra',
        '-fvisibility=hidden',
        '-DNAPI_VERSION=8',
        '-DNODE_GYP_MODULE_NAME=therss_fsat',
        '-I' + headers,
        ...flags,
        join(project, 'native/fsat/binding.cc'),
        '-o',
        partial
      ],
      { stdio: 'inherit' }
    )
    renameSync(partial, target)
  } finally {
    rmSync(partial, { force: true })
  }
  const digest = createHash('sha256').update(readFileSync(target)).digest('hex')
  writeFileSync(
    join(output, 'manifest.json'),
    JSON.stringify({ interfaceVersion: 1, architecture: arch, sha256: digest }) + '\n'
  )
  log('Native fsat: built read-only Node-API filesystem binding for ' + arch + '.')
}
