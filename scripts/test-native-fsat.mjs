// Deterministic checks of the compiled read-only filesystem binding. Every fixture lives in one
// disposable directory below the system temporary directory. No network or user files are used.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  closeSync,
  fstatSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { execPath, getuid, platform } from 'node:process'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const bindingPath = join(project, 'out/native-fsat/therss-fsat.node')
const supported = platform === 'darwin' || platform === 'linux'
const options = { skip: supported ? false : 'The binding is unavailable on this platform.' }
// Root bypasses permission bits, so permission cases cannot be observed there.
const unprivileged = {
  skip: options.skip || (getuid?.() === 0 ? 'Requires a non-root user.' : false)
}

let binding
let base
let fixtureNumber = 0

before(() => {
  if (!supported) return
  binding = createRequire(import.meta.url)(bindingPath)
  // The binding refuses links in every component, so resolve links such as macOS /var here.
  base = mkdtempSync(join(realpathSync(tmpdir()), 'fsat-'))
})

after(() => {
  if (base) rmSync(base, { recursive: true, force: true })
})

function fixture() {
  const directory = join(base, String(++fixtureNumber))
  mkdirSync(directory)
  return directory
}

function openDescriptors() {
  return readdirSync(platform === 'linux' ? '/proc/self/fd' : '/dev/fd').length
}

async function withFd(pending, use) {
  const fd = await pending
  try {
    return await use(fd)
  } finally {
    closeSync(fd)
  }
}

/** Expects a rejection with one of the codes and no path, name or descriptor in the message. */
async function rejects(pending, ...codes) {
  await assert.rejects(pending, (error) => {
    assert.ok(error instanceof Error)
    assert.ok(codes.includes(error.code), `unexpected code ${error.code}`)
    assert.equal(error.message, `${error.code}: filesystem operation failed`)
    return true
  })
}

const byName = (left, right) => (left.name < right.name ? -1 : 1)

test('exports only the frozen interface', options, () => {
  assert.equal(binding.interfaceVersion, 1)
  assert.deepEqual(Object.keys(binding).sort(), [
    'interfaceVersion',
    'listAt',
    'openAt',
    'openRoot'
  ])
})

test('opens and reads verified objects', options, async () => {
  const root = fixture()
  mkdirSync(join(root, 'notes'))
  writeFileSync(join(root, 'notes', '论文 é.md'), 'content')
  await withFd(binding.openRoot(root), async (rootFd) => {
    assert.ok(Number.isInteger(rootFd))
    assert.equal(fstatSync(rootFd).ino, statSync(root).ino)
    await withFd(binding.openAt(rootFd, 'notes', 'directory'), (notesFd) =>
      withFd(binding.openAt(notesFd, '论文 é.md', 'file'), (fileFd) => {
        assert.equal(readFileSync(fileFd, 'utf8'), 'content')
        assert.throws(() => writeFileSync(fileFd, 'changed'), { code: 'EBADF' })
      })
    )
  })
  await withFd(binding.openRoot('/'), (fd) => assert.equal(fstatSync(fd).ino, statSync('/').ino))
})

test('refuses malformed root paths', options, async () => {
  const root = fixture()
  mkdirSync(join(root, 'child'))
  const invalid = [
    '',
    'relative',
    './relative',
    '//',
    `/${root}`,
    `${root}/`,
    `${root}//child`,
    `${root}/./child`,
    `${root}/child/..`,
    `${root}/../${fixtureNumber}`,
    `${root}\0/child`,
    `${root}/\ud800`,
    undefined,
    null,
    7,
    {}
  ]
  for (const path of invalid) await rejects(binding.openRoot(path), 'EINVAL')
  await rejects(binding.openRoot(), 'EINVAL')
  await rejects(binding.openRoot(`/${'a/'.repeat(5000)}a`), 'ENAMETOOLONG')
  await rejects(binding.openRoot(join(root, 'absent')), 'ENOENT')
  writeFileSync(join(root, 'file'), '')
  await rejects(binding.openRoot(join(root, 'file')), 'ENOTDIR')
  await rejects(binding.openRoot(join(root, 'file', 'child')), 'ENOTDIR')
})

test('refuses symbolic links at the root, in ancestors and below', options, async () => {
  const root = fixture()
  mkdirSync(join(root, 'real', 'child'), { recursive: true })
  writeFileSync(join(root, 'real', 'file'), 'secret')
  symlinkSync('real', join(root, 'link'))
  symlinkSync('real/file', join(root, 'file-link'))
  symlinkSync('absent', join(root, 'dangling'))
  await rejects(binding.openRoot(join(root, 'link')), 'ELOOP')
  await rejects(binding.openRoot(join(root, 'link', 'child')), 'ELOOP')
  await withFd(binding.openRoot(root), async (fd) => {
    for (const name of ['link', 'file-link', 'dangling'])
      for (const kind of ['file', 'directory'])
        await rejects(binding.openAt(fd, name, kind), 'ELOOP')
  })
})

test('refuses a file that also has a name outside the root', options, async () => {
  const area = fixture()
  const root = join(area, 'root')
  mkdirSync(root)
  writeFileSync(join(area, 'outside'), 'secret')
  linkSync(join(area, 'outside'), join(root, 'inside'))
  await withFd(binding.openRoot(root), (fd) =>
    rejects(binding.openAt(fd, 'inside', 'file'), 'EMLINK')
  )
})

test('refuses every name of a file with aliases below the root', options, async () => {
  const root = fixture()
  mkdirSync(join(root, 'child'))
  writeFileSync(join(root, 'original'), 'x')
  linkSync(join(root, 'original'), join(root, 'alias'))
  linkSync(join(root, 'original'), join(root, 'child', 'alias'))
  await withFd(binding.openRoot(root), async (fd) => {
    for (const name of ['original', 'alias'])
      await rejects(binding.openAt(fd, name, 'file'), 'EMLINK')
    await withFd(binding.openAt(fd, 'child', 'directory'), (child) =>
      rejects(binding.openAt(child, 'alias', 'file'), 'EMLINK')
    )
  })
})

test('opens a file again once only one name remains', options, async () => {
  const root = fixture()
  writeFileSync(join(root, 'file'), 'single')
  linkSync(join(root, 'file'), join(root, 'alias'))
  await withFd(binding.openRoot(root), async (fd) => {
    await rejects(binding.openAt(fd, 'file', 'file'), 'EMLINK')
    rmSync(join(root, 'alias'))
    await withFd(binding.openAt(fd, 'file', 'file'), (file) => {
      assert.equal(fstatSync(file, { bigint: true }).nlink, 1n)
      assert.equal(readFileSync(file, 'utf8'), 'single')
    })
  })
})

test('does not apply the link limit to directories', options, async () => {
  const root = fixture()
  for (const name of ['a', 'b', 'c']) mkdirSync(join(root, 'parent', name), { recursive: true })
  assert.ok(statSync(join(root, 'parent')).nlink > 1)
  await withFd(binding.openRoot(root), (fd) =>
    withFd(binding.openAt(fd, 'parent', 'directory'), async (parent) =>
      assert.equal((await binding.listAt(parent, 5)).length, 3)
    )
  )
})

test('leaks no descriptor when refusing linked files', options, async () => {
  const root = fixture()
  writeFileSync(join(root, 'file'), '')
  linkSync(join(root, 'file'), join(root, 'alias'))
  await withFd(binding.openRoot(root), async (fd) => {
    await rejects(binding.openAt(fd, 'file', 'file'), 'EMLINK')
    const baseline = openDescriptors()
    for (let pass = 0; pass < 100; pass++)
      await rejects(binding.openAt(fd, pass % 2 ? 'file' : 'alias', 'file'), 'EMLINK')
    assert.equal(openDescriptors(), baseline)
  })
})

test('accepts one valid child name only', options, async () => {
  const root = fixture()
  mkdirSync(join(root, 'child'))
  writeFileSync(join(root, 'child', 'file'), '')
  await withFd(binding.openRoot(root), async (fd) => {
    const invalid = ['', '.', '..', '/', 'child/', 'child/file', '../x', root, 'child\0', '\udc00']
    for (const name of [...invalid, undefined, null, 1])
      for (const kind of ['file', 'directory'])
        await rejects(binding.openAt(fd, name, kind), 'EINVAL')
    for (const kind of ['', 'other', 'directory-and-more-text', 'file\0', undefined, 1])
      await rejects(binding.openAt(fd, 'child', kind), 'EINVAL')
    await rejects(binding.openAt(fd, 'a'.repeat(5000), 'file'), 'ENAMETOOLONG')
    await rejects(binding.openAt(fd, 'a'.repeat(300), 'file'), 'ENAMETOOLONG')
    await rejects(binding.openAt(fd, 'absent', 'file'), 'ENOENT')
  })
})

test('refuses unexpected and special objects without blocking', options, async () => {
  const root = fixture()
  mkdirSync(join(root, 'directory'))
  writeFileSync(join(root, 'file'), '')
  symlinkSync('file', join(root, 'link'))
  execFileSync('mkfifo', [join(root, 'fifo')])
  const server = createServer()
  await new Promise((done, fail) => server.once('error', fail).listen(join(root, 's'), done))
  try {
    await withFd(binding.openRoot(root), async (fd) => {
      await rejects(binding.openAt(fd, 'directory', 'file'), 'EISDIR')
      await rejects(binding.openAt(fd, 'file', 'directory'), 'ENOTDIR')
      for (const name of ['fifo', 's']) {
        await rejects(binding.openAt(fd, name, 'file'), 'ENOTSUP')
        await rejects(binding.openAt(fd, name, 'directory'), 'ENOTDIR')
      }
      assert.deepEqual((await binding.listAt(fd, 10)).sort(byName), [
        { name: 'directory', type: 'directory' },
        { name: 'fifo', type: 'other' },
        { name: 'file', type: 'file' },
        { name: 'link', type: 'symlink' },
        { name: 's', type: 'other' }
      ])
    })
  } finally {
    await new Promise((done) => server.close(done))
  }
})

test('stays bound to the opened directory after its path changes', options, async () => {
  const root = fixture()
  const original = join(root, 'parent')
  mkdirSync(join(original, 'daily'), { recursive: true })
  writeFileSync(join(original, 'daily', 'edition'), 'original')
  await withFd(binding.openRoot(join(original, 'daily')), async (fd) => {
    renameSync(original, join(root, 'moved'))
    mkdirSync(join(root, 'decoy', 'daily'), { recursive: true })
    writeFileSync(join(root, 'decoy', 'daily', 'edition'), 'decoy')
    writeFileSync(join(root, 'decoy', 'daily', 'extra'), 'decoy')
    symlinkSync('decoy', original)

    assert.deepEqual(await binding.listAt(fd, 10), [{ name: 'edition', type: 'file' }])
    await withFd(binding.openAt(fd, 'edition', 'file'), (file) =>
      assert.equal(readFileSync(file, 'utf8'), 'original')
    )
    await rejects(binding.openRoot(join(original, 'daily')), 'ELOOP')
  })
})

test('reports a removed directory instead of an empty listing', options, async () => {
  const root = fixture()
  mkdirSync(join(root, 'gone'))
  await withFd(binding.openRoot(join(root, 'gone')), async (fd) => {
    rmSync(join(root, 'gone'), { recursive: true })
    await rejects(binding.listAt(fd, 10), 'ESTALE')
  })
})

test('bounds listings and repeats them from the start', options, async () => {
  const root = fixture()
  await withFd(binding.openRoot(root), async (fd) => {
    assert.deepEqual(await binding.listAt(fd, 0), [])
    for (const name of ['a', 'b', 'c']) writeFileSync(join(root, name), '')
    for (const [max, expected] of [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 3],
      [5000, 3]
    ])
      assert.equal((await binding.listAt(fd, max)).length, expected)
    const names = async () => (await binding.listAt(fd, 3)).map(({ name }) => name).sort()
    for (let pass = 0; pass < 3; pass++) assert.deepEqual(await names(), ['a', 'b', 'c'])
    const concurrent = await Promise.all(Array.from({ length: 12 }, names))
    for (const listing of concurrent) assert.deepEqual(listing, ['a', 'b', 'c'])
    for (const max of [-1, 5001, 1.5, NaN, Infinity, '3', null, undefined])
      await rejects(binding.listAt(fd, max), 'EINVAL')
  })
})

test('stops one entry past the largest accepted limit', options, async () => {
  const root = fixture()
  for (let index = 0; index < 5010; index++) writeFileSync(join(root, `entry-${index}`), '')
  await withFd(binding.openRoot(root), async (fd) => {
    const pending = binding.listAt(fd, 5000)
    assert.ok(pending instanceof Promise)
    const entries = await pending
    assert.equal(entries.length, 5001)
    assert.equal(new Set(entries.map(({ name }) => name)).size, 5001)
  })
})

test('refuses invalid descriptors and leaves the caller descriptor open', options, async () => {
  const root = fixture()
  writeFileSync(join(root, 'file'), 'x')
  for (const fd of [-1, 1.5, NaN, 2 ** 31, 2 ** 32, '3', null, undefined]) {
    await rejects(binding.openAt(fd, 'file', 'file'), 'EINVAL')
    await rejects(binding.listAt(fd, 1), 'EINVAL')
  }
  await rejects(binding.listAt(2 ** 31 - 1, 1), 'EBADF')
  await withFd(binding.openRoot(root), async (fd) => {
    await withFd(binding.openAt(fd, 'file', 'file'), async (file) => {
      await rejects(binding.listAt(file, 1), 'ENOTDIR')
      await rejects(binding.openAt(file, 'file', 'file'), 'ENOTDIR')
      assert.equal(fstatSync(file).size, 1)
    })
    assert.ok(fstatSync(fd).isDirectory())
  })
})

test('keeps running work bound when the caller closes its descriptor', options, async () => {
  const root = fixture()
  writeFileSync(join(root, 'file'), 'x')
  const fd = await binding.openRoot(root)
  const listing = binding.listAt(fd, 5)
  const opening = binding.openAt(fd, 'file', 'file')
  closeSync(fd)
  assert.deepEqual(await listing, [{ name: 'file', type: 'file' }])
  await withFd(opening, (file) => assert.equal(readFileSync(file, 'utf8'), 'x'))
})

test(
  'reports permission failures and needs only search access to ancestors',
  unprivileged,
  async () => {
    const root = fixture()
    mkdirSync(join(root, 'search', 'child'), { recursive: true })
    mkdirSync(join(root, 'closed'))
    writeFileSync(join(root, 'secret'), '')
    try {
      chmodSync(join(root, 'search'), 0o311)
      chmodSync(join(root, 'closed'), 0)
      chmodSync(join(root, 'secret'), 0)
      await withFd(binding.openRoot(join(root, 'search', 'child')), (fd) => binding.listAt(fd, 1))
      await rejects(binding.openRoot(join(root, 'search')), 'EACCES')
      await rejects(binding.openRoot(join(root, 'closed')), 'EACCES')
      await withFd(binding.openRoot(root), (fd) =>
        rejects(binding.openAt(fd, 'secret', 'file'), 'EACCES')
      )
      await withFd(binding.openRoot(join(root, 'search', 'child')), async (fd) => {
        chmodSync(join(root, 'search', 'child'), 0)
        await rejects(binding.listAt(fd, 1), 'EACCES')
      })
    } finally {
      for (const path of ['search', 'search/child', 'closed', 'secret'])
        chmodSync(join(root, path), 0o700)
    }
  }
)

test('leaks no descriptor on success or failure', options, async () => {
  const root = fixture()
  mkdirSync(join(root, 'child'))
  writeFileSync(join(root, 'file'), '')
  symlinkSync('child', join(root, 'link'))
  await withFd(binding.openRoot(root), async (fd) => {
    const round = async () => {
      closeSync(await binding.openRoot(join(root, 'child')))
      closeSync(await binding.openAt(fd, 'file', 'file'))
      await binding.listAt(fd, 0)
      await binding.listAt(fd, 10)
      await rejects(binding.openRoot(join(root, 'child', 'absent')), 'ENOENT')
      await rejects(binding.openRoot(join(root, 'link')), 'ELOOP')
      await rejects(binding.openAt(fd, 'child', 'file'), 'EISDIR')
      await rejects(binding.openAt(fd, 'child/', 'file'), 'EINVAL')
      await rejects(binding.openAt(fd, 'file', 'wrong'), 'EINVAL')
      await rejects(binding.listAt(fd, -1), 'EINVAL')
    }
    await round()
    const baseline = openDescriptors()
    for (let pass = 0; pass < 50; pass++) await round()
    assert.equal(openDescriptors(), baseline)
  })
})

test('returns close-on-exec descriptors', options, () => {
  const root = fixture()
  writeFileSync(join(root, 'file'), '')
  // execve keeps the same process, so any descriptor without close-on-exec survives into sh.
  const source = `
    const binding = require(process.argv[1])
    ;(async () => {
      const root = await binding.openRoot(process.argv[2])
      const file = await binding.openAt(root, 'file', 'file')
      const check = '[ ! -e /dev/fd/' + root + ' ] && [ ! -e /dev/fd/' + file + ' ] && echo closed'
      process.execve('/bin/sh', ['sh', '-c', check], {})
    })()`
  const child = spawnSync(execPath, ['-e', source, bindingPath, root], { encoding: 'utf8' })
  assert.equal(child.status, 0, child.stderr)
  assert.equal(child.stdout, 'closed\n')
})

test('loads and runs in a worker thread', options, async () => {
  const root = fixture()
  writeFileSync(join(root, 'file'), '')
  const source = `
    const { parentPort, workerData } = require('node:worker_threads')
    const binding = require(workerData.bindingPath)
    ;(async () => {
      const fd = await binding.openRoot(workerData.root)
      const entries = await binding.listAt(fd, 5)
      require('node:fs').closeSync(fd)
      parentPort.postMessage(entries)
    })()`
  const worker = new Worker(source, {
    eval: true,
    workerData: { bindingPath, root },
    trackUnmanagedFds: false
  })
  const entries = await new Promise((done, fail) =>
    worker.once('message', done).once('error', fail)
  )
  await worker.terminate()
  assert.deepEqual(entries, [{ name: 'file', type: 'file' }])
})
