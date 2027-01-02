import type { ReaderState } from '../../../../shared/readerState'
import type { LibrarySnapshot } from './library'

const ARXIV = 'arxiv:'

/** The known papers of the library in the form that the shared text and graph functions read. */
export function readerPapers({
  status,
  works,
  notes,
  projects
}: LibrarySnapshot): ReaderState['papers'] {
  if (status?.phase !== 'ready') return []
  const names = new Map(projects?.map(({ id, name }) => [id, name]))
  return [...works].flatMap(([key, { marks, projectIds }]) =>
    key.startsWith(ARXIV)
      ? [
          {
            arxivId: key.slice(ARXIV.length),
            bookmarked: marks.saved,
            read: marks.read,
            projects: projectIds.flatMap((id) => names.get(id) ?? []),
            notes: (notes.get(key) ?? []).map(({ text }) => text)
          }
        ]
      : []
  )
}
