import { parseReaderNote, READER_NOTE_CATEGORIES } from '../../../../../shared/readerDisplay'
import { detailCopy } from '../../copy/detail'
import type { NoteCategory } from './notes'

/** In the order of the saved names. A saved note keeps its name in every language. */
const IDS = ['method', 'experiment', 'comparison', 'verify'] as const

/** The name of a saved category in the language of the interface. */
export const categoryName = (saved: NoteCategory): string =>
  detailCopy.notes.categoryNames[IDS[READER_NOTE_CATEGORIES.indexOf(saved)]!]

/** The start of a saved note as one line, with the shown name of its category. */
export function excerptText(excerpt: string): string {
  const { category, text } = parseReaderNote(excerpt)
  return category ? `[${categoryName(category as NoteCategory)}] ${text}` : excerpt
}
