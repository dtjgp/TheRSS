import { z } from 'zod'

export const RECENT_DISCOVER_LIMIT = 5

export interface DiscoverSessionSummary {
  readonly id: string
  readonly intent: string
  readonly createdAt: string
  readonly resultCount: number
  /** Null when the session has no result; getLocalResearch then cannot read it. */
  readonly firstItemId: string | null
}

export const discoverSessionSummariesSchema = z
  .array(
    z
      .object({
        id: z.string().min(1).max(300),
        intent: z.string().min(1).max(2_000),
        createdAt: z.iso.datetime(),
        resultCount: z.number().int().min(0).max(100),
        firstItemId: z.string().min(1).max(300).nullable()
      })
      .strict()
  )
  .max(RECENT_DISCOVER_LIMIT)

/** Like llmWikiArxivIdSchema, but it keeps the version. */
export const localPaperIdSchema = z
  .string()
  .max(40)
  .regex(/^\d{4}\.\d{4,5}(?:v[1-9]\d*)?$/u)

export type LocalPaperLookup =
  | { readonly status: 'none' | 'ambiguous' }
  | {
      readonly status: 'found'
      readonly itemId: string
      /** The stored identifier with its version, for example 2612.24109v2. */
      readonly externalId: string
      readonly title: string
      /** Null when discovery_item has the item; otherwise its latest session. */
      readonly sessionId: string | null
    }

export const localPaperLookupSchema: z.ZodType<LocalPaperLookup> = z.discriminatedUnion('status', [
  z.object({ status: z.enum(['none', 'ambiguous']) }).strict(),
  z
    .object({
      status: z.literal('found'),
      itemId: z.string().min(1).max(300),
      externalId: localPaperIdSchema,
      title: z.string().min(1),
      sessionId: z.string().min(1).max(300).nullable()
    })
    .strict()
])
