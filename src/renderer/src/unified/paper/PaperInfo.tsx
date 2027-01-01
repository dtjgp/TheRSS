import { useRef, type ReactNode } from 'react'
import type { WorkKey } from '../../../../shared/library'
import { readerPaperArxivUrl } from '../../../../shared/readerWorkspace'
import { useObservable, useServices } from '../app/services'
import { LoadingLine } from '../components/controls'
import { useKeptFocus, useOnePress } from '../components/onePress'
import { detailCopy } from '../copy/detail'
import { readerCopy } from '../copy/common'
import { usePanelFocus } from './analysis/usePanelFocus'
import { useCanRetry } from './useCanRetry'
import { useWorkRecord } from './useWorkRecord'

const copy = detailCopy.info

export interface PaperInfoProps {
  readonly workKey: WorkKey
  /** Null when arXiv cannot be asked about this work. */
  readonly arxivId: string | null
  /** False where the text before it already says what the button does. */
  readonly isExplained?: boolean
}

/** Holds the button, which goes away with its focus when the answer comes. */
function ButtonPlace({ children }: { readonly children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  usePanelFocus(ref)
  return <div ref={ref}>{children}</div>
}

/**
 * A button that asks arXiv about one number, only after a click. It stands where a work has no
 * abstract, and goes away when one was stored.
 */
export function PaperInfo({ workKey, arxivId, isExplained = true }: PaperInfoProps) {
  const { infos } = useServices().analysis
  const known = useObservable(infos).get(workKey)
  const { phase: reading } = useWorkRecord(workKey)
  const onePress = useOnePress()
  const buttonRef = useKeptFocus()
  const canRetry = useCanRetry()
  if (arxivId === null) return null

  // The record was read since and has no abstract, so the paper can be asked for again.
  const phase = known === 'done' && reading === 'ready' ? undefined : known
  const isRunning = phase === 'running'
  const failure =
    phase === 'missing' || phase === 'limited' || phase === 'failed' ? copy.failures[phase] : null
  const url = readerPaperArxivUrl(arxivId)
  return (
    <div className="tr-paper-info" {...onePress}>
      {phase === undefined && isExplained && <p>{copy.ask}</p>}
      {failure && (
        <p className="tr-field-error" role="status">
          {failure}
        </p>
      )}
      {phase === 'done' && <p role="status">{copy.done}</p>}
      {phase === 'kept' && (
        <p role="status">
          {copy.kept}{' '}
          {url && (
            <a className="tr-link" href={url} target="_blank" rel="noreferrer">
              {readerCopy.openOriginal}
            </a>
          )}
        </p>
      )}
      {phase !== 'done' && phase !== 'kept' && (canRetry || !failure) && (
        <ButtonPlace>
          {/* It keeps the focus while it cannot be used. */}
          <button
            key={isRunning ? 'running' : 'ready'}
            ref={buttonRef}
            type="button"
            className="tr-button"
            aria-disabled={isRunning}
            onClick={() => {
              if (!isRunning) void infos.fetch(workKey)
            }}
          >
            {failure ? copy.retry : copy.get}
          </button>
        </ButtonPlace>
      )}
      {isRunning && <LoadingLine>{copy.asking}</LoadingLine>}
    </div>
  )
}
