import { useEffect } from 'react'
import { workKeyOf } from '../../../../shared/library'
import { llmWikiArxivId } from '../../../../shared/llmWikiLibrary'
import {
  readerPaperArxivUrl,
  type ReaderObsidianOpenRequest,
  type ReaderReportEnvelope
} from '../../../../shared/readerWorkspace'
import { shareLinkRequestSchema, type ShareLinkRequest } from '../../../../shared/shareLink'
import type { PaperMatch } from '../app/localPapers'
import { useObservable, useServices, type UnifiedServices } from '../app/services'
import type { ItemTarget } from '../app/triage'
import type { WikiMatch } from '../app/wikiStatus'
import type { MenuEntry } from '../components/Menu'
import { wikiCopy, wikiMatchText } from '../copy/wiki'
import { libraryCopy } from '../copy/common'
import { lineKey } from '../paper/analysis/actionLines'
import { itemKind, itemTarget, workArxivId, type DetailSubject } from '../paper/subject'
import { mayUseContent } from '../paper/reading/useOwnRecord'
import { openWikiWrite } from './openWikiWrite'
import { isWikiProblem, useWikiProblem } from './useWikiProblem'
import { canCapture } from './wikiWrites'

/** The menu of the system exists only there. */
const isMac = (): boolean => navigator.userAgent.includes('Mac')

const MAX_TITLE = 1_000

/** Only the title and a secure web address; null when there is nothing that can be shared. */
function shareRequest(subject: DetailSubject): ShareLinkRequest | null {
  if (subject.kind === 'analysis') return null
  const [title, url] =
    subject.kind === 'report'
      ? [subject.paper.title, readerPaperArxivUrl(subject.paper.arxivId)]
      : subject.kind === 'item'
        ? [subject.item.title, subject.item.url]
        : [subject.entry?.title?.text ?? '', readerPaperArxivUrl(workArxivId(subject.key) ?? '')]
  const request = shareLinkRequestSchema.safeParse({ title: title.slice(0, MAX_TITLE), url })
  return request.success ? request.data : null
}

/**
 * The note of this paper, else the edition, as this very reply found them. The main process opens
 * a file only while its token still matches.
 */
export function obsidianRequest(
  { sourceScope, result }: ReaderReportEnvelope,
  arxivId: string
): ReaderObsidianOpenRequest | null {
  if (!sourceScope || !result?.date || !result.format) return null
  const { kind, date, note, noteToken, editionToken } = result
  const edition = {
    kind,
    date,
    expectedScope: sourceScope,
    format: result.format === 'json-v1' ? 'json' : 'markdown'
  } as const
  if (note?.status === 'available' && note.arxivId === arxivId && noteToken)
    return { ...edition, expectedTarget: noteToken, arxivId }
  return editionToken ? { ...edition, expectedTarget: editionToken } : null
}

interface Availability {
  /** Why the entry cannot be used now; null when it can. */
  readonly hint: string | null
  readonly open: () => Promise<unknown>
}

const unavailable = (hint: string): Availability => ({ hint, open: () => Promise.resolve() })

function obsidianEntry(
  subject: DetailSubject,
  api: UnifiedServices['api'],
  arxivId: string | null,
  match: WikiMatch | undefined,
  problem: string
): Availability | null {
  if (subject.kind === 'report') {
    const { detail, paper } = subject
    if (!detail) return unavailable(wikiCopy.openPaperFirst)
    if (!detail.obsidianEnabled) return unavailable(wikiCopy.obsidianOff)
    const request = obsidianRequest(detail, paper.arxivId)
    if (!request) return unavailable(wikiCopy.nothingToOpen)
    const open = api.openReaderInObsidian
    return open ? { hint: null, open: () => open(request) } : null
  }
  if (arxivId === null) return null
  const isRecorded = typeof match === 'object' && match.status === 'recorded'
  return isRecorded
    ? { hint: null, open: () => api.openLlmWikiNote(arxivId) }
    : unavailable(wikiMatchText(match, problem))
}

/** The local item of a report paper, or why there is none. */
function localTarget(arxivId: string, match: PaperMatch | undefined): ItemTarget | string {
  if (match?.status !== 'found') return wikiCopy.localPaper[match?.status ?? 'pending']
  const { itemId, title, externalId, sessionId } = match
  const workKey = workKeyOf({ arxivId })
  return { itemId, itemKind: 'paper', title, externalId, sessionId, workKey }
}

/** The entries for Obsidian, sharing, promotion and the Inbox. They act on `subject` only. */
export function useWikiEntries(subject: DetailSubject): readonly MenuEntry[] {
  const services = useServices()
  const { api, library, localPapers, wikiStatus, analysis, beginAction, preferences } = services
  const isReadOnly = useObservable(preferences).environment?.canWriteWiki === false
  const isPaused = useObservable(library).status?.phase === 'failed'
  const reportId = subject.kind === 'report' ? subject.paper.arxivId : null
  const wikiId =
    subject.kind === 'item'
      ? llmWikiArxivId(subject.item)
      : subject.kind === 'work'
        ? workArxivId(subject.key)
        : null
  const paperMatch = useObservable(localPapers).get(reportId ?? '')
  const wikiMatch = useObservable(wikiStatus).get(wikiId ?? '')
  const wikiProblem = useWikiProblem(isWikiProblem(wikiMatch))
  // A menu that opens also repeats a lookup that failed; an open one asks again when it was dropped.
  const isDropped = paperMatch === undefined
  useEffect(() => {
    if (reportId) localPapers.request(reportId)
  }, [localPapers, reportId, isDropped])
  useEffect(() => {
    if (wikiId) wikiStatus.request([wikiId])
  }, [wikiStatus, wikiId])

  if (subject.kind === 'analysis') return []
  const entry = (
    id: string,
    label: string,
    icon: NonNullable<MenuEntry['icon']>,
    hint: string | null,
    onSelect: () => void
  ): MenuEntry => ({
    id,
    label,
    icon,
    disabled: hint !== null,
    ...(hint === null ? {} : { hint }),
    onSelect
  })
  const entries: MenuEntry[] = []
  const line = lineKey(subject)
  /** Each action ends the text that an earlier one left beside it. */
  const begin = () => {
    const action = beginAction()
    if (line !== null) analysis.lines.clear(line, action)
    return action
  }

  const obsidian = obsidianEntry(subject, api, wikiId, wikiMatch, wikiProblem)
  if (obsidian)
    entries.push(
      entry('obsidian', wikiCopy.openInObsidian, 'description', obsidian.hint, () => {
        const action = begin()
        obsidian
          .open()
          .catch(() => analysis.lines.tell(line, () => wikiCopy.obsidianFailed, action))
      })
    )

  const isOwn = mayUseContent(subject)
  const link = shareRequest(subject)
  const share = isMac() ? api.shareLink : undefined
  if (share && (link || !isOwn))
    entries.push(
      entry('share', wikiCopy.share, 'share', isOwn ? null : wikiCopy.notChecked, () => {
        if (!link) return
        const action = begin()
        const fail = () => analysis.lines.tell(line, () => wikiCopy.shareFailed, action)
        share(link).then(({ shown }) => {
          if (!shown) fail()
        }, fail)
      })
    )

  const isPromotion = subject.kind === 'report' || wikiId !== null
  if (
    isPromotion ||
    (subject.kind === 'item' && itemKind(subject.item) !== 'paper' && canCapture(api))
  ) {
    const target =
      subject.kind === 'report'
        ? localTarget(subject.paper.arxivId, paperMatch)
        : !isOwn || (subject.kind === 'item' && subject.checked === false)
          ? wikiCopy.notChecked
          : subject.kind === 'work'
            ? wikiCopy.localPaper.none
            : itemTarget(subject)
    const isKnown = typeof target !== 'string'
    entries.push(
      entry(
        isPromotion ? 'promote' : 'capture',
        isPromotion ? wikiCopy.promote : wikiCopy.capture,
        'add',
        isReadOnly ? wikiCopy.noWrites : isPaused ? libraryCopy.notReady : isKnown ? null : target,
        () => {
          if (isKnown) openWikiWrite(services, isPromotion ? 'promotion' : 'inbox', target)
        }
      )
    )
  }
  return entries
}
