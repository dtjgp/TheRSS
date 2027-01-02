import type { SearchGroup, SearchHit } from '../../../../shared/library'
import type { Navigator } from '../app/navigator'

/** One call of the navigator, with everything that decides what the user sees then. */
type HitAction = {
  [Name in 'openWork' | 'openRecord' | 'openProject']: readonly [
    Name,
    ...Parameters<Navigator[Name]>
  ]
}['openWork' | 'openRecord' | 'openProject']

/**
 * What a row opens: the work with the key that the main process gave. The reader shows the version
 * of the row, except for a daily paper: its content is the report, and only a write uses the origin.
 */
function actionOf(hit: SearchHit, group: SearchGroup): HitAction {
  if (hit.kind === 'project') return ['openProject', hit.project.id]
  if (hit.kind === 'analysis')
    return ['openRecord', { kind: 'analysis', analysisId: hit.analysisId }, hit.entry?.state.key]
  const { key } = hit.entry.state
  if (hit.kind === 'note') return ['openWork', key, { tab: 'notes', noteId: hit.noteId }]
  const { origin } = hit
  if (origin.kind === 'session') {
    // It is stored nowhere else, so only the search has its content.
    const { sessionId, itemId } = origin
    return ['openRecord', { kind: 'discover', sessionId, itemId }, key]
  }
  if (origin.kind === 'item' && group !== 'daily')
    return ['openWork', key, { itemId: origin.itemId }]
  return ['openWork', key, { origin }]
}

export function openHit(
  navigate: Pick<Navigator, 'openWork' | 'openRecord' | 'openProject'>,
  hit: SearchHit,
  group: SearchGroup
): void {
  const action = actionOf(hit, group)
  if (action[0] === 'openWork') navigate.openWork(action[1], action[2])
  else if (action[0] === 'openRecord') navigate.openRecord(action[1], action[2])
  else navigate.openProject(action[1])
}

/** The same text only for the same action. A row can keep its place and its key, but open another version. */
export const nameOfHit = (hit: SearchHit, group: SearchGroup): string =>
  // A ticket is renewed by itself, and the user sees the same then.
  JSON.stringify(actionOf(hit, group), (name, value: unknown) =>
    name === 'ticket' ? undefined : value
  )
export const nameOfDiscover = (intent: string, scope: string): string =>
  JSON.stringify(['openDiscover', intent, scope])
