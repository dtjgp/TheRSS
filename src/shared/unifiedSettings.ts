import { z } from 'zod'
import {
  llmWikiVaultDiagnosticsSchema,
  llmWikiVaultPathSchema,
  LLM_WIKI_VAULT_PATH_MAX_LENGTH
} from './llmWikiSettings'
import type { AnalysisRunner, ModelProviderInput, ModelProviderSummary } from './models'

/**
 * What only the unified interface asks the main process for. Every reply is checked with these
 * schemas in the main process and again in the page. Contract: M4_CONTRACT.md, section 11.
 */

export const UI_THEMES = ['system', 'light', 'dark'] as const
export type UiTheme = (typeof UI_THEMES)[number]

export const UI_LANGUAGES = ['zh', 'en'] as const
export type UiLanguage = (typeof UI_LANGUAGES)[number]
/** Each language is named in itself, so that everybody finds their own. These are not translated. */
export const UI_LANGUAGE_NAMES = {
  zh: '中文',
  en: 'English'
} as const satisfies Readonly<Record<UiLanguage, string>>

/**
 * The names of the simulated services of a trial begin with this. It is a part of stored data and
 * not a text of the interface, so it is the same in every language.
 */
export const SIMULATED_PREFIX = '模拟'

export const ANALYSIS_RUNNERS = [
  'model-provider',
  'codex',
  'claude'
] as const satisfies readonly AnalysisRunner[]
export const DEFAULT_RUNNERS = ['auto', ...ANALYSIS_RUNNERS] as const
/** `auto` is the runner of the last search, or the first one that can be used. */
export type DefaultRunner = (typeof DEFAULT_RUNNERS)[number]

export const ZOOM_MIN = 0.8
export const ZOOM_MAX = 1.5
export const ZOOM_STEP = 0.1

/** One of the steps. A sum of decimal fractions is not exact, so the value is rounded. */
export const zoomStep = (zoom: number): number => Math.round(zoom * 10) / 10

const uiThemeSchema = z.enum(UI_THEMES)
const defaultRunnerSchema = z.enum(DEFAULT_RUNNERS)
const uiLanguageSchema = z.enum(UI_LANGUAGES)

export const uiPreferencesSchema = z
  .object({
    theme: uiThemeSchema,
    zoom: z
      .number()
      .min(ZOOM_MIN)
      .max(ZOOM_MAX)
      .refine((zoom) => zoomStep(zoom) === zoom, 'The zoom has steps of 10%'),
    defaultRunner: defaultRunnerSchema,
    language: uiLanguageSchema
  })
  .strict()
  .readonly()
export type UiPreferences = z.infer<typeof uiPreferencesSchema>

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  theme: 'system',
  zoom: 1,
  defaultRunner: 'auto',
  language: 'zh'
}

/** One field at a time. The zoom has no place here, because only the menu changes it. */
export const uiPreferenceChangeSchema = z.union([
  z.object({ theme: uiThemeSchema }).strict().readonly(),
  z.object({ defaultRunner: defaultRunnerSchema }).strict().readonly(),
  z.object({ language: uiLanguageSchema }).strict().readonly()
])
export type UiPreferenceChange = z.infer<typeof uiPreferenceChangeSchema>

function isLocale(value: string): boolean {
  try {
    return Intl.getCanonicalLocales(value).length === 1
  } catch {
    return false
  }
}

export const uiEnvironmentSchema = z
  .object({
    preferences: uiPreferencesSchema,
    /** The region of the system. It only decides between the 12 and the 24 hour clock. */
    locale: z.string().max(100).refine(isLocale, 'Not a locale'),
    mode: z.enum(['normal', 'trial', 'test-package']),
    canWriteWiki: z.boolean(),
    canRefreshSources: z.boolean()
  })
  .strict()
  .readonly()
export type UiEnvironment = z.infer<typeof uiEnvironmentSchema>

const failedSchema = z
  .object({ status: z.literal('failed') })
  .strict()
  .readonly()
const notSavedSchema = z
  .object({ status: z.literal('not-saved') })
  .strict()
  .readonly()
const unknownSchema = z
  .object({ status: z.literal('unknown') })
  .strict()
  .readonly()
/** Only of a read. */
export type Failed = z.infer<typeof failedSchema>
/** It is certain that nothing was stored. */
export type NotSaved = z.infer<typeof notSavedSchema>
/** It can be stored already. */
export type Unknown = z.infer<typeof unknownSchema>

export const FAILED: Failed = { status: 'failed' }
export const NOT_SAVED: NotSaved = { status: 'not-saved' }
export const UNKNOWN: Unknown = { status: 'unknown' }

export const savePreferenceResultSchema = z.discriminatedUnion('status', [
  z
    .object({ status: z.literal('saved'), preferences: uiPreferencesSchema })
    .strict()
    .readonly(),
  notSavedSchema,
  unknownSchema
])
export type SavePreferenceResult = z.infer<typeof savePreferenceResultSchema>

// ---------- Statistics

const count = z.number().int().nonnegative()
const day = z.iso.date()
const totals = { searches: count, results: count, analyses: count }

export const STATISTICS_DAYS = [7, 30, 90] as const
export const statisticsQuerySchema = z
  .object({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]) })
  .strict()
  .readonly()
export type StatisticsQuery = z.infer<typeof statisticsQuerySchema>

const statisticsSchema = z
  .object({
    generatedAt: z.iso.datetime(),
    /** From the first to the last day; a day without a record has zeros. */
    days: z
      .array(
        z
          .object({ date: day, ...totals, legacyToday: count })
          .strict()
          .readonly()
      )
      .min(1)
      .max(90)
      .readonly(),
    inRange: z.object(totals).strict().readonly(),
    allTime: z
      .object({ ...totals, analyzedPapers: count })
      .strict()
      .readonly(),
    /** Of the chosen days. */
    sources: z
      .array(
        z
          .object({ source: z.string().min(1).max(100), results: count })
          .strict()
          .readonly()
      )
      .max(1_000)
      .readonly(),
    /** Null when the old Today never ran. */
    legacyToday: z
      .object({ inRange: count, allTime: count, firstDate: day, lastDate: day })
      .strict()
      .readonly()
      .nullable()
  })
  .strict()
  .readonly()
export type Statistics = z.infer<typeof statisticsSchema>
export type StatisticsDay = Statistics['days'][number]
export type StatisticsTotals = Statistics['inRange']

export const statisticsResultSchema = z.discriminatedUnion('status', [
  z
    .object({ status: z.literal('ready'), statistics: statisticsSchema })
    .strict()
    .readonly(),
  failedSchema
])
export type StatisticsResult = z.infer<typeof statisticsResultSchema>

// ---------- The model service. No reply has the key, a part of it, its length or its ciphertext.

export const modelProviderSummarySchema = z
  .object({
    id: z.string().min(1).max(200),
    name: z.string().max(200),
    protocol: z.enum(['openai-compatible', 'anthropic-compatible']),
    /** Empty when the stored address must not be shown. */
    baseUrl: z.string().max(4_000),
    model: z.string().max(400),
    hasCredential: z.boolean(),
    updatedAt: z.string().max(100)
  })
  .strict()
  .readonly() satisfies z.ZodType<ModelProviderSummary>

const PROVIDER_FIELDS = ['name', 'baseUrl', 'model', 'apiKey'] as const

export const saveProviderResultSchema = z.discriminatedUnion('status', [
  z
    .object({ status: z.literal('saved'), provider: modelProviderSummarySchema })
    .strict()
    .readonly(),
  z
    .object({
      status: z.literal('refused'),
      reason: z.enum(['invalid', 'contains-key', 'key-required', 'no-encryption', 'trial']),
      /** Only the names of the fields, never a value. */
      fields: z.array(z.enum(PROVIDER_FIELDS)).max(PROVIDER_FIELDS.length).readonly()
    })
    .strict()
    .readonly(),
  notSavedSchema,
  unknownSchema
])
export type SaveProviderResult = z.infer<typeof saveProviderResultSchema>

export const testProviderResultSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.enum([
        'connected',
        'authentication_failed',
        'dns_failed',
        'model_not_found',
        'timeout',
        'protocol_error',
        'network_error'
      ]),
      testedAt: z.iso.datetime()
    })
    .strict()
    .readonly(),
  z
    .object({
      status: z.literal('refused'),
      /** `key-unreadable`: the key is stored, and the system does not decrypt it. */
      reason: z.enum(['no-provider', 'trial', 'key-unreadable'])
    })
    .strict()
    .readonly(),
  failedSchema
])
export type TestProviderResult = z.infer<typeof testProviderResultSchema>

export const clearProviderKeyResultSchema = z.discriminatedUnion('status', [
  z
    .object({ status: z.literal('cleared'), provider: modelProviderSummarySchema })
    .strict()
    .readonly(),
  notSavedSchema,
  unknownSchema
])
export type ClearProviderKeyResult = z.infer<typeof clearProviderKeyResultSchema>

/** A shorter key, for example one of a local service, can be an ordinary word. */
const SHORTEST_CHECKED_KEY = 8

/**
 * The fields that contain the whole key of the same input. The page empties them before it sends
 * or keeps anything, and the main process refuses them on its own.
 */
export function fieldsWithKey(
  input: Pick<ModelProviderInput, 'name' | 'baseUrl' | 'model' | 'apiKey'>
): readonly ('name' | 'baseUrl' | 'model')[] {
  const key = input.apiKey?.trim() ?? ''
  if (key.length < SHORTEST_CHECKED_KEY) return []
  return (['name', 'baseUrl', 'model'] as const).filter((field) => input[field].includes(key))
}

// ---------- The wiki folder

const wikiDiagnosticsSchema = llmWikiVaultDiagnosticsSchema
  .extend({
    /** Null in the test package, which has no default folder. The old interface is unchanged. */
    defaultPath: z.string().min(1).max(LLM_WIKI_VAULT_PATH_MAX_LENGTH).nullable()
  })
  .readonly()
export type WikiDiagnostics = z.infer<typeof wikiDiagnosticsSchema>

const wikiStates = [
  z
    .object({ status: z.literal('unselected') })
    .strict()
    .readonly(),
  z
    .object({ status: z.literal('checked'), diagnostics: wikiDiagnosticsSchema })
    .strict()
    .readonly(),
  /** The folder is certainly stored, and its check failed. */
  z
    .object({ status: z.literal('unchecked'), path: llmWikiVaultPathSchema })
    .strict()
    .readonly()
] as const
export const wikiStateSchema = z.discriminatedUnion('status', wikiStates)
export type WikiState = z.infer<typeof wikiStateSchema>
export const getWikiResultSchema = z.discriminatedUnion('status', [...wikiStates, failedSchema])
export const saveWikiPathResultSchema = z.discriminatedUnion('status', [
  ...wikiStates,
  notSavedSchema,
  unknownSchema
])
export const wikiPathArgumentSchema = llmWikiVaultPathSchema

// ---------- Before a window closes

const requestId = z.string().min(1).max(100)
export const leaveMessageSchema = z
  .object({ kind: z.enum(['ask', 'resume']), requestId })
  .strict()
  .readonly()
/** `ask`: stop editing and answer. `resume`: editing goes on. */
export type LeaveMessage = z.infer<typeof leaveMessageSchema>

export const leaveAnswerSchema = z
  .object({ requestId, notes: z.boolean(), settings: z.boolean(), saving: z.boolean() })
  .strict()
  .readonly()
/** Only whether there is something of each kind, never its content. */
export type LeaveAnswer = z.infer<typeof leaveAnswerSchema>

export interface UnifiedApi {
  getEnvironment(): Promise<UiEnvironment>
  savePreference(change: UiPreferenceChange): Promise<SavePreferenceResult>
  getStatistics(query: StatisticsQuery): Promise<StatisticsResult>
  saveProvider(input: ModelProviderInput): Promise<SaveProviderResult>
  /** Tests what is stored. It takes no key. */
  testProvider(): Promise<TestProviderResult>
  clearProviderKey(): Promise<ClearProviderKeyResult>
  getWiki(): Promise<WikiState | Failed>
  /** Null goes back to the default folder, or to no folder in the test package. */
  saveWikiPath(path: string | null): Promise<WikiState | NotSaved | Unknown>
  onLeave(listener: (message: LeaveMessage) => void): () => void
  answerLeave(answer: LeaveAnswer): void
}

/** The methods that answer. The two others are messages about closing the window. */
export type UnifiedCall = Exclude<keyof UnifiedApi, 'onLeave' | 'answerLeave'>

/** The check of each reply, for both sides. */
export const unifiedReplySchemas = {
  getEnvironment: uiEnvironmentSchema,
  savePreference: savePreferenceResultSchema,
  getStatistics: statisticsResultSchema,
  saveProvider: saveProviderResultSchema,
  testProvider: testProviderResultSchema,
  clearProviderKey: clearProviderKeyResultSchema,
  getWiki: getWikiResultSchema,
  saveWikiPath: saveWikiPathResultSchema
} as const satisfies {
  readonly [K in UnifiedCall]: z.ZodType<Awaited<ReturnType<UnifiedApi[K]>>>
}
