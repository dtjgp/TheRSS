import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import {
  confirmReportRootIdentity,
  isReportRootChanged,
  openVerifiedReportTarget,
  readReport,
  ReportTargetError
} from '../core/integrations/reportReader'
import { validateSafeVaultRoot, type VaultRootFs } from '../core/integrations/llmWikiVaultPaths'
import type { StillWanted } from '../core/stillWanted'
import type { ResearchRepository } from '../core/storage/researchRepository'
import { llmWikiVaultPathSchema } from '../shared/llmWikiSettings'
import { readerScopeSchema, type ReaderSettings } from '../shared/readerState'
import {
  parseStrictReaderSettings,
  readerConfigSnapshotSchema,
  readerObsidianOpenRequestSchema,
  readerReportEnvelopeSchema,
  readerReportRequestSchema,
  readerRootConfirmationTokenSchema,
  readerStateEnvelopeSchema,
  readerStateUpdateRequestSchema,
  type ReaderConfigSnapshot,
  type ReaderReportEnvelope,
  type ReaderSourceOrigin,
  type ReaderStateEnvelope
} from '../shared/readerWorkspace'
import { allowsDailyReferences, buildReportQuery } from './readerReportQuery'
import { ReaderRootTrust, type ReaderRootCandidate } from './readerRootTrust'
import { optionsForTask } from './readerTask'

/** After its window was left, a call ends at its next use of the database. */
export interface ReaderService {
  getConfig(stillWanted?: StillWanted): Promise<ReaderConfigSnapshot>
  saveSettings(candidate: unknown, stillWanted?: StillWanted): Promise<ReaderConfigSnapshot>
  /** Trust the exact replacement folder a snapshot token was issued for; saving never does. */
  confirmRoot(token: unknown, stillWanted?: StillWanted): Promise<ReaderConfigSnapshot>
  readReport(candidate: unknown, stillWanted?: StillWanted): Promise<ReaderReportEnvelope>
  getState(expectedScope?: unknown, stillWanted?: StillWanted): Promise<ReaderStateEnvelope>
  updateState(candidate: unknown, stillWanted?: StillWanted): Promise<ReaderStateEnvelope>
  openInObsidian(candidate: unknown, stillWanted?: StillWanted): Promise<{ opened: true }>
  /** Advance shared source generation and notify listeners when an inherited source commits. */
  notifyExternalSourceChanged(): void
}

export interface ReaderServiceOptions {
  readonly repository: Pick<
    ResearchRepository,
    | 'getReaderSettings'
    | 'saveReaderSettings'
    | 'getReaderState'
    | 'updateReaderState'
    | 'getLlmWikiVaultPath'
  >
  readonly getEnvPath: () => string | undefined
  readonly openExternal: (url: string) => Promise<void> | void
  /** Optional metadata seam for deterministic root-validation cancellation tests. */
  readonly rootFs?: VaultRootFs
  /** Optional test seams; production defaults to native confirm/read/handoff. */
  readonly confirmRootIdentity?: typeof confirmReportRootIdentity
  readonly readReport?: typeof readReport
  readonly openVerifiedTarget?: typeof openVerifiedReportTarget
  /** Fired synchronously after a source-affecting settings write or folder confirmation commits. */
  readonly onSourceConfigCommitted?: () => void
}

interface ResolvedReaderSource {
  readonly snapshot: ReaderConfigSnapshot
  readonly canonicalRoot: string | null
  readonly rootIdentity: string | null
  readonly configuredCandidate: string | null
  readonly superseded?: boolean
  readonly rootChanged?: boolean
}

const ROOT_CHANGED_DETAIL =
  'The configured report folder was replaced with a different folder at runtime. Re-confirm the folder in Reader settings to continue.'
const ROOT_CONFIRMATION_REJECTED_DETAIL = `The confirmation was not accepted because the folder or settings changed. ${ROOT_CHANGED_DETAIL}`
const ROOT_UNVERIFIED_DETAIL = 'The configured report folder could not be verified safely.'

function opaqueScopeFor(canonicalRoot: string, rootIdentity: string): string {
  return `src_${createHash('sha256').update(`${canonicalRoot}\0${rootIdentity}`).digest('hex').slice(0, 32)}`
}

function exactBigIntIdentity(stat: unknown): string | null {
  if (!stat || typeof stat !== 'object') return null
  const { dev, ino } = stat as { dev?: unknown; ino?: unknown }
  return typeof dev === 'bigint' && typeof ino === 'bigint' ? `${dev}:${ino}` : null
}

function unavailableReason(reason: string): string {
  if (reason === 'missing') return 'The configured report folder does not exist.'
  if (reason === 'symlink')
    return 'The configured report folder path contains a symbolic link. Choose a real folder.'
  if (reason === 'not-directory') return 'The configured report path is not a folder.'
  if (reason === 'unreadable') return 'The configured report folder could not be read.'
  return 'The configured report folder path is not a safe absolute folder path.'
}

function parseEnvOverride(raw: string | undefined): {
  valid: string | null
  display: string | null
} {
  if (raw === undefined || raw.trim().length === 0) return { valid: null, display: null }
  const parsed = llmWikiVaultPathSchema.safeParse(raw)
  if (parsed.success && parsed.data !== null) return { valid: parsed.data, display: parsed.data }
  const clean = raw
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, 4096)
  return { valid: null, display: clean || '[invalid THERSS_LLM_WIKI_PATH]' }
}

function currentConfiguredCandidate(options: ReaderServiceOptions): {
  readonly settings: ReaderSettings
  readonly envOverride: { valid: string | null; display: string | null }
  readonly origin: ReaderSourceOrigin
  readonly candidateRoot: string | null
} {
  const settings = options.repository.getReaderSettings()
  const envOverride = parseEnvOverride(options.getEnvPath())
  if (!settings.enabled) {
    return { settings, envOverride, origin: 'disabled', candidateRoot: null }
  }
  if (envOverride.display !== null) {
    return { settings, envOverride, origin: 'env', candidateRoot: envOverride.valid }
  }
  if (settings.root !== null) {
    return { settings, envOverride, origin: 'reader-custom', candidateRoot: settings.root }
  }
  const wikiCustom = options.repository.getLlmWikiVaultPath()
  if (wikiCustom !== null) {
    return { settings, envOverride, origin: 'wiki-custom', candidateRoot: wikiCustom }
  }
  return { settings, envOverride, origin: 'unconfigured', candidateRoot: null }
}

interface RootTrustContext {
  readonly trust: ReaderRootTrust
  readonly generation: number
  /** Present only while a consumed confirmation is being verified again. */
  readonly confirmation?: {
    readonly candidate: ReaderRootCandidate
    /** Runs in the same turn as the trust change, before any other request can observe it. */
    readonly commit: () => void
  }
}

async function resolveActiveSource(
  options: ReaderServiceOptions,
  { trust, generation, confirmation }: RootTrustContext,
  isStillValid: () => boolean
): Promise<ResolvedReaderSource> {
  const { settings, envOverride, origin, candidateRoot } = currentConfiguredCandidate(options)
  if (origin === 'disabled') {
    return {
      snapshot: readerConfigSnapshotSchema.parse({
        settings,
        effectiveRoot: null,
        origin: 'disabled',
        envOverridePath: envOverride.display,
        status: 'disabled',
        detail: 'Paper Reader is off. Enable it and choose a local folder to start reading.',
        sourceScope: null
      }),
      canonicalRoot: null,
      rootIdentity: null,
      configuredCandidate: null
    }
  }
  if (origin === 'unconfigured') {
    return {
      snapshot: readerConfigSnapshotSchema.parse({
        settings,
        effectiveRoot: null,
        origin,
        envOverridePath: envOverride.display,
        status: 'unconfigured',
        detail: 'No report folder is configured. Choose a folder or enter an absolute folder path.',
        sourceScope: null
      }),
      canonicalRoot: null,
      rootIdentity: null,
      configuredCandidate: null
    }
  }
  if (!candidateRoot) {
    return {
      snapshot: readerConfigSnapshotSchema.parse({
        settings,
        effectiveRoot: envOverride.display,
        origin,
        envOverridePath: envOverride.display,
        status: 'unavailable',
        detail: 'THERSS_LLM_WIKI_PATH is not a safe absolute folder path.',
        sourceScope: null
      }),
      canonicalRoot: null,
      rootIdentity: null,
      configuredCandidate: null
    }
  }

  const baseFs: VaultRootFs = options.rootFs ?? {
    lstat: (path) => lstat(path, { bigint: true }),
    realpath
  }
  let superseded = false
  const preflightRef: {
    current: { readonly path: string; readonly identity: string | null } | null
  } = { current: null }
  const checkActive = (): boolean => {
    if (!isStillValid()) return false
    const live = currentConfiguredCandidate(options)
    if (!live.settings.enabled || live.origin !== origin || live.candidateRoot !== candidateRoot) {
      return false
    }
    if (
      live.settings.dailyDir !== settings.dailyDir ||
      live.settings.weeklyDir !== settings.weeklyDir ||
      live.settings.notesDir !== settings.notesDir
    ) {
      return false
    }
    return true
  }
  /** Another folder seen here voids prompts and running confirmations before the next await. */
  const observeRoot = (root: string, identity: string): void =>
    trust.observe({ root, identity, origin, configuredRoot: candidateRoot, generation })
  const guardedFs: VaultRootFs = {
    async lstat(path) {
      if (!checkActive()) {
        superseded = true
        throw new Error('Reader request superseded')
      }
      const stat = await baseFs.lstat(path)
      if (!checkActive()) {
        superseded = true
        throw new Error('Reader request superseded')
      }
      const identity = exactBigIntIdentity(stat)
      preflightRef.current = { path, identity }
      if (identity && path === candidateRoot) observeRoot(path, identity)
      return stat
    },
    async realpath(path) {
      if (!checkActive()) {
        superseded = true
        throw new Error('Reader request superseded')
      }
      const resolved = await baseFs.realpath(path)
      if (!checkActive()) {
        superseded = true
        throw new Error('Reader request superseded')
      }
      return resolved
    }
  }

  const checked = await validateSafeVaultRoot(candidateRoot, guardedFs)
  if (superseded || !checkActive()) {
    return {
      snapshot: readerConfigSnapshotSchema.parse({
        settings,
        effectiveRoot: candidateRoot,
        origin,
        envOverridePath: envOverride.display,
        status: 'unavailable',
        detail: 'Reader configuration changed while checking the local folder.',
        sourceScope: null
      }),
      canonicalRoot: null,
      rootIdentity: null,
      configuredCandidate: candidateRoot,
      superseded: true
    }
  }
  if (!checked.ok) {
    trust.invalidate()
    return {
      snapshot: readerConfigSnapshotSchema.parse({
        settings,
        effectiveRoot: candidateRoot,
        origin,
        envOverridePath: envOverride.display,
        status: 'unavailable',
        detail: unavailableReason(checked.reason),
        sourceScope: null
      }),
      canonicalRoot: null,
      rootIdentity: null,
      configuredCandidate: candidateRoot
    }
  }

  const unavailable = (
    detail: string,
    extra: { readonly superseded?: boolean; readonly rootChanged?: boolean } = {},
    confirmationToken?: string
  ): ResolvedReaderSource => ({
    snapshot: readerConfigSnapshotSchema.parse({
      settings,
      effectiveRoot: checked.root,
      origin,
      envOverridePath: envOverride.display,
      status: 'unavailable',
      detail,
      sourceScope: null,
      ...(confirmationToken ? { rootConfirmationToken: confirmationToken } : {})
    }),
    canonicalRoot: null,
    rootIdentity: null,
    configuredCandidate: candidateRoot,
    ...extra
  })

  const preflightIdentity =
    preflightRef.current?.path === checked.root ? preflightRef.current.identity : null
  if (!preflightIdentity) {
    trust.invalidate()
    return unavailable(ROOT_UNVERIFIED_DETAIL)
  }
  // A prompt for another folder may have been issued while this request waited for realpath.
  observeRoot(checked.root, preflightIdentity)
  const readRootIdentity = options.confirmRootIdentity ?? confirmReportRootIdentity
  let confirmedIdentity: string | null = null
  try {
    confirmedIdentity = await readRootIdentity(checked.root, checkActive)
  } catch {
    // Same as an unverifiable folder; the native message may contain a path.
  }
  if (superseded || !checkActive()) {
    return unavailable('Reader configuration changed while checking the local folder.', {
      superseded: true
    })
  }
  if (!confirmedIdentity) {
    trust.invalidate()
    return unavailable(ROOT_UNVERIFIED_DETAIL)
  }
  const verdict = trust.evaluate(
    {
      root: checked.root,
      identity: confirmedIdentity,
      origin,
      configuredRoot: candidateRoot,
      generation
    },
    preflightIdentity,
    confirmation?.candidate ?? null
  )
  if (!verdict.trusted) {
    return unavailable(ROOT_CHANGED_DETAIL, { rootChanged: true }, verdict.confirmationToken)
  }
  if (verdict.newlyConfirmed) confirmation?.commit()

  const scope = opaqueScopeFor(checked.root, confirmedIdentity)
  return {
    snapshot: readerConfigSnapshotSchema.parse({
      settings,
      effectiveRoot: checked.root,
      origin,
      envOverridePath: envOverride.display,
      status: 'ready',
      detail: 'Local report source is ready (read-only).',
      sourceScope: scope,
      // The receipt of this very confirmation. A ready source alone never implies acceptance.
      ...(verdict.newlyConfirmed ? { rootConfirmationAccepted: true } : {})
    }),
    canonicalRoot: checked.root,
    rootIdentity: confirmedIdentity,
    configuredCandidate: candidateRoot
  }
}

const OBSIDIAN_CHANGED_AFTER_DISPATCH =
  'Reader source changed while Obsidian handoff was in progress.'
const OBSIDIAN_OPEN_FAILED = 'Obsidian could not be opened for this item.'

async function dispatchObsidianExternal(
  openExternal: ReaderServiceOptions['openExternal'],
  absolutePath: string,
  activeCheck: () => boolean
): Promise<void> {
  if (!activeCheck()) {
    throw new Error('Reader configuration changed before Obsidian could be opened.')
  }
  try {
    await openExternal(`obsidian://open?path=${encodeURIComponent(absolutePath)}`)
  } catch {
    throw new Error(activeCheck() ? OBSIDIAN_OPEN_FAILED : OBSIDIAN_CHANGED_AFTER_DISPATCH)
  }
  if (!activeCheck()) throw new Error(OBSIDIAN_CHANGED_AFTER_DISPATCH)
}

function mapObsidianHandoffError(error: unknown, stillActive: boolean): Error {
  if (!stillActive) return new Error(OBSIDIAN_CHANGED_AFTER_DISPATCH)
  if (error instanceof ReportTargetError) {
    return error.reason === 'rootChanged' ? new Error(ROOT_CHANGED_DETAIL) : error
  }
  if (error instanceof Error && error.message === OBSIDIAN_OPEN_FAILED) return error
  return new Error('Obsidian handoff could not be completed.')
}

const STATE_CONFLICT = 'Reader state changed. Reload it before you save again.'
const STATE_WRITE_FAILED = 'Changes could not be saved.'

/** Only the exact compare-and-swap notice is public; other text may hold paths or SQL. */
function stateWriteError(error: unknown): Error {
  return new Error(
    error instanceof Error && error.message === STATE_CONFLICT ? STATE_CONFLICT : STATE_WRITE_FAILED
  )
}

export function createReaderService(shared: ReaderServiceOptions): ReaderService {
  let configGeneration = 0
  const trust = new ReaderRootTrust()

  /** Resolve for one captured generation; `isStillValid` adds request-specific conditions. */
  const resolveSource = (
    options: ReaderServiceOptions,
    generation: number,
    isStillValid: () => boolean = () => true,
    confirmation?: RootTrustContext['confirmation']
  ): Promise<ResolvedReaderSource> =>
    resolveActiveSource(
      options,
      { trust, generation, ...(confirmation ? { confirmation } : {}) },
      () => generation === configGeneration && isStillValid()
    )

  const commitSourceChange = (): void => {
    ++configGeneration
    shared.onSourceConfigCommitted?.()
  }

  /** Refused confirmations report the current source, never the one the caller asked about. */
  const snapshotAfterRefusal = async (
    options: ReaderServiceOptions
  ): Promise<ReaderConfigSnapshot> => {
    let resolved = await resolveSource(options, configGeneration)
    // A concurrent save or confirmation may finish first; its result is the one to show.
    if (resolved.superseded) resolved = await resolveSource(options, configGeneration)
    return resolved.rootChanged
      ? { ...resolved.snapshot, detail: ROOT_CONFIRMATION_REJECTED_DETAIL }
      : resolved.snapshot
  }

  const isStillActive = (
    options: ReaderServiceOptions,
    gen: number,
    resolved: ResolvedReaderSource,
    checks: {
      readonly kind?: 'daily' | 'weekly'
      readonly obsidian?: boolean
      readonly linkNotes?: boolean
    } = {}
  ): boolean => {
    if (gen !== configGeneration) return false
    const live = currentConfiguredCandidate(options)
    if (!live.settings.enabled) return false
    if (live.origin !== resolved.snapshot.origin) return false
    if (live.candidateRoot !== resolved.configuredCandidate) return false
    if (
      live.settings.dailyDir !== resolved.snapshot.settings.dailyDir ||
      live.settings.weeklyDir !== resolved.snapshot.settings.weeklyDir ||
      live.settings.notesDir !== resolved.snapshot.settings.notesDir
    ) {
      return false
    }
    if (checks.kind === 'daily' && !live.settings.daily) return false
    if (checks.kind === 'weekly' && !live.settings.weekly) return false
    if (
      checks.kind &&
      allowsDailyReferences(live.settings, checks.kind) !==
        allowsDailyReferences(resolved.snapshot.settings, checks.kind)
    ) {
      return false
    }
    if (checks.linkNotes && !live.settings.linkNotes) return false
    if (checks.obsidian && !live.settings.obsidian) return false
    return true
  }

  return {
    async getConfig(stillWanted) {
      const options = optionsForTask(shared, stillWanted)
      return (await resolveSource(options, configGeneration)).snapshot
    },

    async saveSettings(candidate, stillWanted) {
      const options = optionsForTask(shared, stillWanted)
      const validated = parseStrictReaderSettings(candidate)
      options.repository.saveReaderSettings(validated)
      commitSourceChange()
      return (await resolveSource(options, configGeneration)).snapshot
    },

    async confirmRoot(candidate, stillWanted) {
      const options = optionsForTask(shared, stillWanted)
      const token = readerRootConfirmationTokenSchema.parse(candidate)
      const generation = configGeneration
      const accepted = trust.consume(token, generation)
      if (!accepted) return snapshotAfterRefusal(options)
      let resolved: ResolvedReaderSource
      try {
        resolved = await resolveSource(options, generation, undefined, {
          candidate: accepted,
          commit: commitSourceChange
        })
      } finally {
        trust.settle(accepted)
      }
      if (resolved.superseded) return snapshotAfterRefusal(options)
      return resolved.rootChanged
        ? { ...resolved.snapshot, detail: ROOT_CONFIRMATION_REJECTED_DETAIL }
        : resolved.snapshot
    },

    notifyExternalSourceChanged() {
      commitSourceChange()
    },

    async readReport(candidate, stillWanted) {
      const options = optionsForTask(shared, stillWanted)
      const request = readerReportRequestSchema.parse(candidate)
      const gen = configGeneration
      const initial = currentConfiguredCandidate(options).settings
      if (!initial.enabled) {
        return readerReportEnvelopeSchema.parse({
          sourceScope: null,
          readerEnabled: false,
          moduleEnabled: false,
          obsidianEnabled: initial.obsidian,
          result: null,
          detail: 'Paper Reader is off. Enable it and choose a local folder to start reading.'
        })
      }
      const initiallyEnabled = request.kind === 'daily' ? initial.daily : initial.weekly
      if (!initiallyEnabled) {
        return readerReportEnvelopeSchema.parse({
          sourceScope: null,
          readerEnabled: true,
          moduleEnabled: false,
          obsidianEnabled: initial.obsidian,
          result: null,
          detail: `${request.kind === 'daily' ? 'Daily' : 'Weekly'} reports are turned off in Reader settings.`
        })
      }
      const resolved = await resolveSource(options, gen, () => {
        const live = currentConfiguredCandidate(options).settings
        return (
          live.enabled &&
          (request.kind === 'daily' ? live.daily : live.weekly) &&
          allowsDailyReferences(live, request.kind) === allowsDailyReferences(initial, request.kind)
        )
      })
      const { settings } = resolved.snapshot
      if (!settings.enabled || gen !== configGeneration || resolved.superseded) {
        const live = currentConfiguredCandidate(options).settings
        return readerReportEnvelopeSchema.parse({
          sourceScope: null,
          readerEnabled: live.enabled,
          moduleEnabled: live.enabled && (request.kind === 'daily' ? live.daily : live.weekly),
          obsidianEnabled: live.obsidian,
          result: null,
          detail: live.enabled
            ? 'Reader configuration changed while reading; refresh to load the active source.'
            : 'Paper Reader is off. Enable it and choose a local folder to start reading.'
        })
      }
      const moduleEnabled = request.kind === 'daily' ? settings.daily : settings.weekly
      if (!moduleEnabled) {
        return readerReportEnvelopeSchema.parse({
          sourceScope: resolved.snapshot.sourceScope,
          readerEnabled: true,
          moduleEnabled: false,
          obsidianEnabled: settings.obsidian,
          result: null,
          detail: `${request.kind === 'daily' ? 'Daily' : 'Weekly'} reports are turned off in Reader settings.`
        })
      }
      if (
        resolved.snapshot.status !== 'ready' ||
        !resolved.canonicalRoot ||
        !resolved.rootIdentity
      ) {
        return readerReportEnvelopeSchema.parse({
          sourceScope: null,
          readerEnabled: true,
          moduleEnabled: true,
          obsidianEnabled: settings.obsidian,
          result: null,
          detail: resolved.snapshot.detail
        })
      }
      const activeCheck = () => isStillActive(options, gen, resolved, { kind: request.kind })
      const query = buildReportQuery(settings, request)
      const readImpl = options.readReport ?? readReport
      const result = await readImpl(
        resolved.canonicalRoot,
        query,
        activeCheck,
        resolved.rootIdentity
      )
      if (!activeCheck()) {
        const live = currentConfiguredCandidate(options).settings
        return readerReportEnvelopeSchema.parse({
          sourceScope: null,
          readerEnabled: live.enabled,
          moduleEnabled: live.enabled && (request.kind === 'daily' ? live.daily : live.weekly),
          obsidianEnabled: live.obsidian,
          result: null,
          detail: live.enabled
            ? 'Reader configuration changed while reading; stale edition was discarded.'
            : 'Paper Reader was turned off before the read completed.'
        })
      }
      if (isReportRootChanged(result)) {
        // Still the current generation: treat it like a failed verification of the folder.
        trust.invalidate()
        return readerReportEnvelopeSchema.parse({
          sourceScope: null,
          readerEnabled: true,
          moduleEnabled: true,
          obsidianEnabled: settings.obsidian,
          result: null,
          detail: ROOT_CHANGED_DETAIL
        })
      }
      return readerReportEnvelopeSchema.parse({
        sourceScope: resolved.snapshot.sourceScope,
        readerEnabled: true,
        moduleEnabled: true,
        obsidianEnabled: settings.obsidian,
        result,
        detail: result.detail
      })
    },

    async getState(expectedScope, stillWanted) {
      const options = optionsForTask(shared, stillWanted)
      const gen = configGeneration
      const resolved = await resolveSource(options, gen)
      if (resolved.rootChanged) throw new Error(ROOT_CHANGED_DETAIL)
      if (expectedScope !== undefined) {
        const expected = readerScopeSchema.parse(expectedScope)
        if (
          resolved.superseded ||
          !isStillActive(options, gen, resolved) ||
          !resolved.snapshot.sourceScope ||
          resolved.snapshot.sourceScope !== expected
        ) {
          throw new Error('The active reader source changed; refresh before reading state.')
        }
      }
      if (
        resolved.superseded ||
        !isStillActive(options, gen, resolved) ||
        !resolved.snapshot.sourceScope
      ) {
        return readerStateEnvelopeSchema.parse({ sourceScope: null, state: { papers: [] } })
      }
      const state = options.repository.getReaderState(resolved.snapshot.sourceScope)
      return readerStateEnvelopeSchema.parse({
        sourceScope: resolved.snapshot.sourceScope,
        state
      })
    },

    async updateState(candidate, stillWanted) {
      const options = optionsForTask(shared, stillWanted)
      const { expectedScope, change } = readerStateUpdateRequestSchema.parse(candidate)
      const gen = configGeneration
      let resolved: ResolvedReaderSource
      let active: boolean
      try {
        resolved = await resolveSource(options, gen)
        active = !resolved.superseded && isStillActive(options, gen, resolved)
      } catch (error) {
        throw stateWriteError(error)
      }
      if (resolved.rootChanged) throw new Error(ROOT_CHANGED_DETAIL)
      if (!active || !resolved.snapshot.sourceScope) {
        throw new Error('No active reader source is configured; edits were not saved.')
      }
      if (resolved.snapshot.sourceScope !== expectedScope) {
        throw new Error('The active reader source changed before your edits could be saved.')
      }
      try {
        const state = options.repository.updateReaderState(resolved.snapshot.sourceScope, change)
        return readerStateEnvelopeSchema.parse({
          sourceScope: resolved.snapshot.sourceScope,
          state
        })
      } catch (error) {
        throw stateWriteError(error)
      }
    },

    async openInObsidian(candidate, stillWanted) {
      const options = optionsForTask(shared, stillWanted)
      const request = readerObsidianOpenRequestSchema.parse(candidate)
      const gen = configGeneration
      const initial = currentConfiguredCandidate(options).settings
      if (
        !initial.enabled ||
        !initial.obsidian ||
        (request.kind === 'daily' ? !initial.daily : !initial.weekly) ||
        (request.arxivId && !initial.linkNotes)
      ) {
        throw new Error('Obsidian handoff is turned off or reader settings changed.')
      }
      const resolved = await resolveSource(options, gen, () => {
        const live = currentConfiguredCandidate(options).settings
        return (
          live.enabled &&
          live.obsidian &&
          (request.kind === 'daily' ? live.daily : live.weekly) &&
          allowsDailyReferences(live, request.kind) ===
            allowsDailyReferences(initial, request.kind) &&
          (!request.arxivId || live.linkNotes)
        )
      })
      if (resolved.rootChanged) throw new Error(ROOT_CHANGED_DETAIL)
      const { settings } = resolved.snapshot
      const checks = {
        kind: request.kind,
        obsidian: true,
        linkNotes: Boolean(request.arxivId)
      } as const
      const activeCheck = () =>
        !resolved.superseded && isStillActive(options, gen, resolved, checks)
      if (!activeCheck()) {
        throw new Error('Obsidian handoff is turned off or reader settings changed.')
      }
      if (
        resolved.snapshot.status !== 'ready' ||
        !resolved.canonicalRoot ||
        !resolved.rootIdentity ||
        !resolved.snapshot.sourceScope
      ) {
        throw new Error(resolved.snapshot.detail)
      }
      if (resolved.snapshot.sourceScope !== request.expectedScope) {
        throw new Error('The active reader source changed before Obsidian could be opened.')
      }
      const query = buildReportQuery(settings, {
        kind: request.kind,
        date: request.date,
        format: request.format,
        ...(request.arxivId ? { arxivId: request.arxivId } : {})
      })
      const openImpl = options.openVerifiedTarget ?? openVerifiedReportTarget
      try {
        await openImpl(
          resolved.canonicalRoot,
          query,
          request.expectedTarget,
          activeCheck,
          (absolutePath) =>
            dispatchObsidianExternal(options.openExternal, absolutePath, activeCheck),
          resolved.rootIdentity
        )
      } catch (error) {
        const stillActive = activeCheck()
        if (stillActive && error instanceof ReportTargetError && error.reason === 'rootChanged') {
          trust.invalidate()
        }
        throw mapObsidianHandoffError(error, stillActive)
      }
      if (!activeCheck()) throw new Error(OBSIDIAN_CHANGED_AFTER_DISPATCH)
      return { opened: true }
    }
  }
}
