import { createHash } from 'node:crypto'
import { close as closeFd, fstat as fstatFd, read as readFd } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { llmWikiVaultPathSchema } from '../../shared/llmWikiSettings'

/**
 * Bounded, read-only, descriptor-bound file access for the report reader.
 *
 * All access goes through the private `therss-fsat` Node-API binding (interface version 1):
 * `openRoot` walks from `/` without following links, `openAt` opens one validated name below an
 * already verified directory descriptor, and `listAt` enumerates that same descriptor. Reads,
 * listings and identity checks therefore use the verified objects, never a re-resolved path.
 * When the binding is missing or incompatible the reader is unavailable; there is no fallback to
 * path-based opening. Descriptors are closed on every path, including cancellation and errors.
 */

export const REPORT_READER_LIMITS = {
  reportBytes: 1024 * 1024,
  noteBytes: 1024 * 1024,
  headerBytes: 16 * 1024,
  dirEntries: 5_000,
  noteDepth: 6,
  attempts: 3
} as const

export type ReportReadFailure =
  'missing' | 'unsafe' | 'oversize' | 'encoding' | 'changed' | 'inactive'

export class ReportReadError extends Error {
  constructor(readonly reason: ReportReadFailure) {
    super(`Report source ${reason}`)
  }
}

/** Control failures abort the whole attempt: the source changed or the request was superseded. */
export function controlReason(error: unknown): 'changed' | 'inactive' | null {
  return error instanceof ReportReadError &&
    (error.reason === 'changed' || error.reason === 'inactive')
    ? error.reason
    : null
}

export function rethrowControl(error: unknown): void {
  if (controlReason(error)) throw error
}

function errorCode(error: unknown): string | null {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : null
}

/** Map any filesystem or binding failure onto a typed reason without leaking the path. */
export function readFailure(error: unknown): ReportReadError {
  if (error instanceof ReportReadError) return error
  return new ReportReadError(errorCode(error) === 'ENOENT' ? 'missing' : 'unsafe')
}

export interface ReportStat {
  readonly dev: bigint
  readonly ino: bigint
  readonly size: bigint
  readonly mtimeNs: bigint
  readonly ctimeNs: bigint
  /** Link count. Regular files must have exactly one name (`1n`); directories are not limited. */
  readonly nlink: bigint
  isFile(): boolean
  isDirectory(): boolean
}
export type ReportEntryType = 'file' | 'directory' | 'symlink' | 'other'
export interface ReportDirEntry {
  readonly name: string
  readonly type: ReportEntryType
}
export type ReportOpenKind = 'file' | 'directory'

/** Descriptor-based primitives. Production uses the native binding; tests may inject doubles. */
export interface ReportIo {
  openRoot(absolutePath: string): Promise<number>
  openAt(dirFd: number, name: string, kind: ReportOpenKind): Promise<number>
  listAt(dirFd: number, max: number): Promise<ReportDirEntry[]>
  fstat(fd: number): Promise<ReportStat>
  read(
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number
  ): Promise<number>
  close(fd: number): Promise<void>
}

interface FsatBinding {
  readonly interfaceVersion: number
  openRoot(absolutePath: string): unknown
  openAt(dirFd: number, name: string, kind: ReportOpenKind): unknown
  listAt(dirFd: number, max: number): unknown
}

const ENTRY_TYPES = new Set<ReportEntryType>(['file', 'directory', 'symlink', 'other'])
const fstatAsync = promisify(fstatFd)
const readAsync = promisify(readFd)
const closeAsync = promisify(closeFd)

function descriptor(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new ReportReadError('unsafe')
  return value as number
}

/** Reject anything other than one plain path component. */
export function isSafeEntryName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 255 &&
    name !== '.' &&
    name !== '..' &&
    !name.includes('/') &&
    !name.includes('\0')
  )
}

function entries(value: unknown, max: number): ReportDirEntry[] {
  if (!Array.isArray(value) || value.length > max + 1) throw new ReportReadError('unsafe')
  return value.map((entry: unknown) => {
    const { name, type } = (entry ?? {}) as { name?: unknown; type?: unknown }
    if (!isSafeEntryName(name) || !ENTRY_TYPES.has(type as ReportEntryType))
      throw new ReportReadError('unsafe')
    return { name, type: type as ReportEntryType }
  })
}

/** Wrap a loaded binding; validation of every returned value happens here, not in callers. */
export function reportIoFromBinding(binding: unknown): ReportIo | null {
  const candidate = binding as Partial<FsatBinding> | null
  if (
    !candidate ||
    candidate.interfaceVersion !== 1 ||
    typeof candidate.openRoot !== 'function' ||
    typeof candidate.openAt !== 'function' ||
    typeof candidate.listAt !== 'function'
  )
    return null
  const native = candidate as FsatBinding
  return {
    openRoot: async (path) => descriptor(await native.openRoot(path)),
    openAt: async (dirFd, name, kind) => {
      if (!isSafeEntryName(name)) throw new ReportReadError('unsafe')
      return descriptor(await native.openAt(dirFd, name, kind))
    },
    listAt: async (dirFd, max) => entries(await native.listAt(dirFd, max), max),
    fstat: (fd) => fstatAsync(fd, { bigint: true }),
    read: async (fd, buffer, offset, length, position) =>
      (await readAsync(fd, buffer, offset, length, position)).bytesRead,
    close: (fd) => closeAsync(fd)
  }
}

/** The packaged binding beside `out/main`, or the development build output for source runs. */
function bindingPath(): string {
  return /[\\/]src[\\/]core[\\/]integrations$/u.test(__dirname)
    ? join(__dirname, '../../../out/native-fsat/therss-fsat.node')
    : join(__dirname, '../native-fsat/therss-fsat.node')
}

let nativeIo: ReportIo | null | undefined

/** Load the native binding once. Missing, failing or incompatible bindings yield null. */
export function loadNativeReportIo(): ReportIo | null {
  if (nativeIo !== undefined) return nativeIo
  try {
    nativeIo = reportIoFromBinding(createRequire(import.meta.url)(bindingPath()))
  } catch {
    nativeIo = null
  }
  return nativeIo
}

const sameObject = (left: ReportStat, right: ReportStat) =>
  left.dev === right.dev && left.ino === right.ino
const sameDirectory = (left: ReportStat, right: ReportStat) =>
  sameObject(left, right) && right.isDirectory() && left.ctimeNs === right.ctimeNs
/**
 * A file with a second name elsewhere on the volume cannot be shown to come only from the approved
 * root, so regular files are accepted only with exactly one link (checked before reading).
 */
const singleLink = (stat: ReportStat) => stat.nlink === 1n
const sameFile = (left: ReportStat, right: ReportStat) =>
  sameObject(left, right) &&
  right.isFile() &&
  singleLink(left) &&
  singleLink(right) &&
  left.size === right.size &&
  left.mtimeNs === right.mtimeNs &&
  left.ctimeNs === right.ctimeNs

export function fileIdentity(stat: ReportStat): string {
  return `${stat.dev}:${stat.ino}`
}

export function contentHash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Strict UTF-8. A truncated prefix may end inside a character; anything else invalid fails. */
export function decodeText(bytes: Uint8Array, truncated = false): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: truncated })
  } catch {
    throw new ReportReadError('encoding')
  }
}

/** Normalize line endings and drop C0 controls other than tab and newline. Text stays literal. */
export function normalizeText(text: string): string {
  return text.replaceAll('\r\n', '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, '') // eslint-disable-line no-control-regex
}

export interface ReadFile {
  readonly bytes: Buffer
  /** Only for prefix reads: the file is longer than the bytes returned. */
  readonly truncated: boolean
  readonly stat: ReportStat
}

function segments(relative: string): string[] {
  return relative.split('/').filter(Boolean)
}

interface OpenDir {
  readonly fd: number
  readonly stat: ReportStat
}

/**
 * One request's view of an approved root, pinned by an open root descriptor. Every operation is
 * guarded by `isActive`; `close()` releases every descriptor the session owns.
 */
export class ReportSession {
  private readonly dirs = new Map<string, OpenDir>()
  private readonly files = new Map<string, ReportStat>()

  private constructor(
    readonly root: string,
    private readonly io: ReportIo,
    private readonly isActive: () => boolean
  ) {}

  /**
   * Open and pin the root, or return null when it is not a safe, real folder. Before anything
   * below the root is read, a second walk from `/` must reach the same object, so an ancestor that
   * was swapped only while the first walk ran (and then restored) fails this attempt.
   */
  static async open(
    io: ReportIo,
    root: string,
    isActive: () => boolean,
    confirm = true
  ): Promise<ReportSession | null> {
    const parsed = llmWikiVaultPathSchema.safeParse(root)
    if (!parsed.success || !parsed.data) return null
    const session = new ReportSession(parsed.data, io, isActive)
    try {
      session.dirs.set('', await session.openDirectory(() => io.openRoot(parsed.data!)))
    } catch (error) {
      await session.close()
      rethrowControl(error)
      return null
    }
    if (confirm) {
      try {
        await session.confirmRoot()
      } catch (error) {
        await session.close()
        throw error
      }
    }
    return session
  }

  /** A fresh walk of the configured path still reaches the pinned root object. */
  private async confirmRoot(): Promise<void> {
    const fresh = await ReportSession.open(this.io, this.root, this.isActive, false)
    if (!fresh) throw new ReportReadError('changed')
    const same = sameObject(fresh.dirs.get('')!.stat, this.dirs.get('')!.stat)
    await fresh.close()
    if (!same) throw new ReportReadError('changed')
  }

  get rootIdentity(): string {
    return fileIdentity(this.dirs.get('')!.stat)
  }

  absolute(relative: string): string {
    return relative ? join(this.root, relative) : this.root
  }

  guard(): void {
    if (!this.isActive()) throw new ReportReadError('inactive')
  }

  private async closeQuietly(fd: number): Promise<void> {
    await this.io.close(fd).catch(() => undefined)
  }

  private async openDirectory(opener: () => Promise<number>): Promise<OpenDir> {
    this.guard()
    let fd: number
    try {
      fd = await opener()
    } catch (error) {
      throw readFailure(error)
    }
    try {
      this.guard()
      const stat = await this.io.fstat(fd)
      if (!stat.isDirectory()) throw new ReportReadError('unsafe')
      return { fd, stat }
    } catch (error) {
      await this.closeQuietly(fd)
      throw readFailure(error)
    }
  }

  /** Open (once) every directory from the root down to `relative`, each below its parent fd. */
  async directory(relative: string): Promise<OpenDir> {
    const parts = segments(relative)
    let current = this.dirs.get('')!
    for (let index = 0; index < parts.length; index += 1) {
      const key = parts.slice(0, index + 1).join('/')
      let next = this.dirs.get(key)
      if (!next) {
        const parent = current
        next = await this.openDirectory(() => this.io.openAt(parent.fd, parts[index]!, 'directory'))
        this.dirs.set(key, next)
      }
      current = next
    }
    return current
  }

  private async openFile(relative: string): Promise<number> {
    const parts = segments(relative)
    const parent = await this.directory(parts.slice(0, -1).join('/'))
    this.guard()
    try {
      return await this.io.openAt(parent.fd, parts.at(-1) ?? '', 'file')
    } catch (error) {
      throw readFailure(error)
    }
  }

  private async readOpen(fd: number, limit: number, mode: 'full' | 'prefix'): Promise<ReadFile> {
    this.guard()
    const before = await this.io.fstat(fd)
    if (!before.isFile() || !singleLink(before)) throw new ReportReadError('unsafe')
    if (mode === 'full' && before.size > BigInt(limit)) throw new ReportReadError('oversize')
    const buffer = Buffer.alloc(mode === 'prefix' ? limit : limit + 1)
    let total = 0
    while (total < buffer.length) {
      this.guard()
      const bytesRead = await this.io.read(fd, buffer, total, buffer.length - total, total)
      if (bytesRead === 0) break
      total += bytesRead
    }
    if (mode === 'full' && total > limit) throw new ReportReadError('oversize')
    this.guard()
    const after = await this.io.fstat(fd)
    const expected = after.size < BigInt(buffer.length) ? Number(after.size) : buffer.length
    if (!sameFile(before, after) || total !== expected) throw new ReportReadError('changed')
    return {
      bytes: buffer.subarray(0, total),
      truncated: mode === 'prefix' && after.size > BigInt(limit),
      stat: after
    }
  }

  /**
   * Read a regular file below the root to EOF (short reads continue), never more than `limit`
   * bytes (+1 to detect oversize). `prefix` returns at most `limit` bytes and marks truncation.
   */
  async readFile(
    relative: string,
    limit: number,
    mode: 'full' | 'prefix' = 'full'
  ): Promise<ReadFile> {
    const fd = await this.openFile(relative)
    try {
      const read = await this.readOpen(fd, limit, mode)
      this.files.set(relative, read.stat)
      return read
    } catch (error) {
      throw readFailure(error)
    } finally {
      await this.closeQuietly(fd)
    }
  }

  /** List one verified directory descriptor with a hard entry cap. */
  async list(
    relative: string,
    cap: number = REPORT_READER_LIMITS.dirEntries
  ): Promise<ReportDirEntry[]> {
    const dir = await this.directory(relative)
    this.guard()
    let listed: ReportDirEntry[]
    try {
      listed = await this.io.listAt(dir.fd, cap)
    } catch (error) {
      throw readFailure(error)
    }
    this.guard()
    if (listed.length > cap) throw new ReportReadError('oversize')
    return listed
  }

  /**
   * Everything this request used is still exactly as observed: directories are the same objects
   * with unchanged entries, and each read file is still linked at its name with the same metadata.
   */
  async verify(): Promise<void> {
    // The configured path must still lead (without links) to the pinned root object.
    await this.confirmRoot()
    await this.checkDirectories()
    for (const [relative, observed] of this.files) {
      let fd: number
      try {
        fd = await this.openFile(relative)
      } catch (error) {
        rethrowControl(error)
        throw new ReportReadError('changed')
      }
      try {
        this.guard()
        if (!sameFile(observed, await this.io.fstat(fd))) throw new ReportReadError('changed')
      } finally {
        await this.closeQuietly(fd)
      }
    }
    // An entry added to an already compared directory while the files were rechecked (for
    // example a second note claiming the same ID) changes that directory: compare them again.
    await this.checkDirectories()
  }

  /** Every pinned directory is still the same object with unchanged entries (ctime). */
  private async checkDirectories(): Promise<void> {
    for (const dir of this.dirs.values()) {
      this.guard()
      if (!sameDirectory(dir.stat, await this.io.fstat(dir.fd)))
        throw new ReportReadError('changed')
    }
  }

  /**
   * Before an external handoff by path, in this order:
   * 1. a fresh walk from `/` reaches the same root, directories and single-link file object, and
   *    that file's current bytes hash to `sha256`;
   * 2. everything else this request used is unchanged ({@link verify});
   * 3. after the content was read, another fresh walk resolves the complete name chain to the same
   *    objects again without reading content, and then no pinned directory has changed.
   * Step 3 is the last observation; the caller hands off right after it.
   */
  async revalidatePath(relative: string, sha256: string): Promise<void> {
    try {
      await this.walkTarget(relative, sha256)
      await this.verify()
      await this.walkTarget(relative, null)
      await this.checkDirectories()
    } catch (error) {
      rethrowControl(error)
      throw new ReportReadError('changed')
    }
  }

  /**
   * One fresh walk from `/` to `relative`: the same root, directories and file object. With
   * `sha256`, the file's current bytes must also hash to it. Mismatching handles are closed
   * without reading content.
   */
  private async walkTarget(relative: string, sha256: string | null): Promise<void> {
    const fresh = await ReportSession.open(this.io, this.root, this.isActive, false)
    if (!fresh) throw new ReportReadError('changed')
    try {
      const parts = segments(relative)
      for (let index = 0; index <= parts.length - 1; index += 1) {
        const key = parts.slice(0, index).join('/')
        const expected = this.dirs.get(key)
        const actual = await fresh.directory(key)
        if (!expected || !sameObject(expected.stat, actual.stat))
          throw new ReportReadError('changed')
      }
      const observed = this.files.get(relative)
      const fd = await fresh.openFile(relative)
      try {
        this.guard()
        const stat = await this.io.fstat(fd)
        if (!observed || !sameFile(observed, stat)) throw new ReportReadError('changed')
        if (sha256 === null) return
        const read = await fresh.readOpen(fd, Number(stat.size), 'full')
        if (contentHash(read.bytes) !== sha256) throw new ReportReadError('changed')
      } finally {
        await fresh.closeQuietly(fd)
      }
    } catch (error) {
      rethrowControl(error)
      throw new ReportReadError('changed')
    } finally {
      await fresh.close()
    }
  }

  /** Release every directory descriptor. Safe to call more than once. */
  async close(): Promise<void> {
    const open = [...this.dirs.values()]
    this.dirs.clear()
    await Promise.all(open.map(({ fd }) => this.closeQuietly(fd)))
  }
}

export type FolderLayout = 'current' | 'legacy' | 'custom'
export interface ResolvedFolder {
  readonly path: string
  readonly layout: FolderLayout
}

/**
 * Resolve a configured folder, or the first existing default. An existing but unsafe default
 * fails closed instead of silently falling through to an older layout.
 */
export async function resolveFolder(
  session: ReportSession,
  configured: string | undefined,
  defaults: readonly [current: string, legacy: string]
): Promise<ResolvedFolder | null> {
  const candidates: ResolvedFolder[] = configured
    ? [{ path: configured, layout: 'custom' }]
    : [
        { path: defaults[0], layout: 'current' },
        { path: defaults[1], layout: 'legacy' }
      ]
  for (const candidate of candidates) {
    try {
      await session.directory(candidate.path)
      return candidate
    } catch (error) {
      const failure = readFailure(error)
      if (failure.reason !== 'missing') throw failure
    }
  }
  return null
}
