import { useEffect } from 'react'
import { useObservable, useServices } from '../app/services'
import type { WikiMatch } from '../app/wikiStatus'
import { wikiStatusCopy } from '../copy/common'
import { wikiFolderOf } from '../settings/connections/wikiFolder'

export const isWikiProblem = (match: WikiMatch | undefined): boolean =>
  match === 'failed' || (typeof match === 'object' && match.status === 'unavailable')

/**
 * Why the wiki says nothing: no folder was selected, or it cannot be read. Without a folder a status
 * is the same as with one that cannot be read, so the folder itself is asked, once for each window.
 */
export function useWikiProblem(hasProblem: boolean): string {
  const folder = wikiFolderOf(useServices())
  const { state } = useObservable(folder)
  useEffect(() => {
    if (hasProblem) folder.readOnce()
  }, [folder, hasProblem])
  return state?.status === 'unselected' ? wikiStatusCopy.unselected : wikiStatusCopy.unavailable
}
