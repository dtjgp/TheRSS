import { z } from 'zod'
import { reportTicketSchema } from './library'
import { llmWikiArxivIdSchema } from './llmWikiLibrary'
import {
  readerChangeSchema,
  readerScopeSchema,
  readerSettingsSchema,
  readerStateSchema,
  type ReaderChange,
  type ReaderSettings,
  type ReaderState
} from './readerState'
import {
  reportReaderResultSchema,
  reportReaderTargetTokenSchema,
  reportRelativeDirSchema
} from './reportReader'

const isoDateSchema = z.iso.date()

export const readerSourceOriginSchema = z.enum([
  'disabled',
  'env',
  'reader-custom',
  'wiki-custom',
  'unconfigured'
])
export type ReaderSourceOrigin = z.infer<typeof readerSourceOriginSchema>

export const readerConfigStatusSchema = z.enum(['disabled', 'unconfigured', 'ready', 'unavailable'])
export type ReaderConfigStatus = z.infer<typeof readerConfigStatusSchema>

/** Ephemeral capability held by the settings UI, never part of persisted reader settings. */
export const readerRootConfirmationTokenSchema = z
  .string()
  .length(64)
  .regex(/^[a-f0-9]{64}$/u)

export const readerConfigSnapshotSchema = z
  .object({
    settings: readerSettingsSchema,
    effectiveRoot: z.string().max(4096).nullable(),
    origin: readerSourceOriginSchema,
    envOverridePath: z.string().max(4096).nullable(),
    status: readerConfigStatusSchema,
    detail: z.string().max(500),
    sourceScope: readerScopeSchema.nullable(),
    rootConfirmationToken: readerRootConfirmationTokenSchema.optional(),
    // Set only by the confirmation call that actually committed the replacement.
    rootConfirmationAccepted: z.literal(true).optional()
  })
  .strict()
  .refine(
    (value) =>
      value.rootConfirmationToken === undefined ||
      (value.settings.enabled &&
        value.status === 'unavailable' &&
        value.sourceScope === null &&
        !!value.effectiveRoot &&
        value.origin !== 'disabled' &&
        value.origin !== 'unconfigured'),
    'Only an unavailable reader folder can require confirmation'
  )
  .refine(
    (value) =>
      value.rootConfirmationAccepted === undefined ||
      (value.settings.enabled &&
        value.status === 'ready' &&
        value.sourceScope !== null &&
        !!value.effectiveRoot &&
        value.origin !== 'disabled' &&
        value.origin !== 'unconfigured'),
    'A confirmation receipt requires a ready reader folder'
  )

export type ReaderConfigSnapshot = z.infer<typeof readerConfigSnapshotSchema>

export const readerReportRequestSchema = z
  .object({
    kind: z.enum(['daily', 'weekly']),
    date: isoDateSchema.optional(),
    arxivId: llmWikiArxivIdSchema.optional(),
    format: z.enum(['auto', 'json', 'markdown']).optional()
  })
  .strict()

export type ReaderReportRequest = z.infer<typeof readerReportRequestSchema>

export const readerReportEnvelopeSchema = z
  .object({
    sourceScope: readerScopeSchema.nullable(),
    readerEnabled: z.boolean(),
    moduleEnabled: z.boolean(),
    obsidianEnabled: z.boolean(),
    result: reportReaderResultSchema.nullable(),
    detail: z.string().max(500),
    /** Names the edition in a write of the library. Only a start with a library issues it. */
    ticket: reportTicketSchema.optional()
  })
  .strict()

export type ReaderReportEnvelope = z.infer<typeof readerReportEnvelopeSchema>

export const readerStateEnvelopeSchema = z
  .object({
    sourceScope: readerScopeSchema.nullable(),
    state: readerStateSchema
  })
  .strict()

export type ReaderStateEnvelope = z.infer<typeof readerStateEnvelopeSchema>

export const readerStateUpdateRequestSchema = z
  .object({
    expectedScope: readerScopeSchema,
    change: readerChangeSchema
  })
  .strict()

export const readerObsidianOpenRequestSchema = z
  .object({
    kind: z.enum(['daily', 'weekly']),
    date: isoDateSchema,
    expectedScope: readerScopeSchema,
    expectedTarget: reportReaderTargetTokenSchema,
    format: z.enum(['json', 'markdown']),
    arxivId: llmWikiArxivIdSchema.optional()
  })
  .strict()

export type ReaderObsidianOpenRequest = z.infer<typeof readerObsidianOpenRequestSchema>

/** Validate ReaderSettings against both readerState and reportReader relative-dir policies. */
export function parseStrictReaderSettings(candidate: unknown): ReaderSettings {
  const settings = readerSettingsSchema.parse(candidate)
  if (settings.dailyDir !== null) reportRelativeDirSchema.parse(settings.dailyDir)
  if (settings.weeklyDir !== null) reportRelativeDirSchema.parse(settings.weeklyDir)
  if (settings.notesDir !== null) reportRelativeDirSchema.parse(settings.notesDir)
  return settings
}

export function readerPaperArxivUrl(arxivId: string): string {
  return `https://arxiv.org/abs/${encodeURIComponent(arxivId)}`
}

export type { ReaderChange, ReaderSettings, ReaderState }
