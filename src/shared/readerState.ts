import { z } from 'zod'
import { llmWikiArxivIdSchema } from './llmWikiLibrary'
import { llmWikiRelativePathSchema } from './llmWikiPromotion'
import { llmWikiVaultPathSchema } from './llmWikiSettings'

export const READER_STATE_MAX_PAPERS = 5_000
export const READER_PROJECTS_MAX = 20
export const READER_PROJECT_MAX_LENGTH = 120
export const READER_NOTES_MAX = 20
export const READER_NOTE_MAX_LENGTH = 4_000

const UNSAFE_LABEL_CHARACTER = /[\p{Cc}\p{Cf}\p{Cs}]/u
// Notes are multi-line user text. Joiners stay valid because emoji and several scripts need them.
const UNSAFE_NOTE_CHARACTER = /[^\P{Cc}\n\t]|\p{Cs}/u

const projectsSchema = z
  .array(
    z
      .string()
      .max(READER_PROJECT_MAX_LENGTH)
      .refine((name) => !UNSAFE_LABEL_CHARACTER.test(name), 'Project names must be plain text')
      .trim()
      .min(1)
  )
  .max(READER_PROJECTS_MAX)
  .transform((names) => [...new Set(names)])

const notesSchema = z
  .array(
    z
      .string()
      .max(READER_NOTE_MAX_LENGTH)
      .transform((note) => note.replace(/\r\n?/gu, '\n'))
      .refine((note) => !UNSAFE_NOTE_CHARACTER.test(note), 'Notes must be plain text')
      .refine((note) => note.trim().length > 0, 'Notes cannot be blank')
  )
  .max(READER_NOTES_MAX)

/** Opaque key that Electron main derives from the canonical source identity; never a path. */
export const readerScopeSchema = z
  .string()
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9:_-]*$/u, 'Expected an opaque reader scope')

const readerPaperStateSchema = z
  .object({
    arxivId: llmWikiArxivIdSchema,
    bookmarked: z.boolean(),
    read: z.boolean(),
    projects: projectsSchema,
    notes: notesSchema
  })
  .strict()

export const readerStateSchema = z
  .object({
    papers: z
      .array(readerPaperStateSchema)
      .max(READER_STATE_MAX_PAPERS)
      .refine(
        (papers) => new Set(papers.map((paper) => paper.arxivId)).size === papers.length,
        'Reader state cannot repeat a paper'
      )
  })
  .strict()

/**
 * A projects or notes value replaces the whole array, so it must carry the exact prior array that
 * the writer saw. Storage rejects the change when that array is no longer current.
 */
export const readerChangeSchema = z
  .object({
    arxivId: llmWikiArxivIdSchema,
    bookmarked: z.boolean().optional(),
    read: z.boolean().optional(),
    projects: projectsSchema.optional(),
    expectedProjects: projectsSchema.optional(),
    notes: notesSchema.optional(),
    expectedNotes: notesSchema.optional()
  })
  .strict()
  .refine(
    ({ projects, expectedProjects }) =>
      (projects === undefined) === (expectedProjects === undefined),
    { path: ['expectedProjects'], message: 'Projects and their prior value must be sent together' }
  )
  .refine(({ notes, expectedNotes }) => (notes === undefined) === (expectedNotes === undefined), {
    path: ['expectedNotes'],
    message: 'Notes and their prior value must be sent together'
  })
  .refine(
    (change) =>
      Object.entries(change).some(([key, value]) => key !== 'arxivId' && value !== undefined),
    'A reader change must update at least one field'
  )

const mappedDirectorySchema = llmWikiRelativePathSchema
  .refine((path) => !UNSAFE_LABEL_CHARACTER.test(path), 'Expected a plain relative folder')
  .nullable()

export const readerSettingsSchema = z
  .object({
    root: llmWikiVaultPathSchema,
    daily: z.boolean(),
    weekly: z.boolean(),
    linkNotes: z.boolean(),
    obsidian: z.boolean(),
    format: z.enum(['auto', 'json', 'markdown']),
    dailyDir: mappedDirectorySchema,
    weeklyDir: mappedDirectorySchema,
    notesDir: mappedDirectorySchema,
    enabled: z.boolean()
  })
  .strict()

export type ReaderState = z.infer<typeof readerStateSchema>
export type ReaderChange = z.infer<typeof readerChangeSchema>
export type ReaderSettings = z.infer<typeof readerSettingsSchema>

/** The new reader stays off until the user opts in. */
export const DEFAULT_READER_SETTINGS: Readonly<ReaderSettings> = Object.freeze({
  root: null,
  daily: true,
  weekly: true,
  linkNotes: true,
  obsidian: false,
  format: 'auto',
  dailyDir: null,
  weeklyDir: null,
  notesDir: null,
  enabled: false
})
