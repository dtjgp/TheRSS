import { useLayoutEffect, useRef, type ReactNode, type Ref } from 'react'
import type { DiscoverySource } from '../../../../shared/discovery'
import { useObservable, useServices } from '../app/services'
import { Button, LinkButton, LoadingLine, Notice } from '../components/controls'
import { Disclosure } from '../components/Disclosure'
import { sourceName } from '../copy/sourceNames'
import {
  evidenceText,
  itemKindNames,
  localTime,
  receiptHeading,
  wikiCopy,
  wikiMatchText
} from '../copy/wiki'
import { paperNumber, wikiStatusCopy } from '../copy/common'
import { isWikiProblem, useWikiProblem } from './useWikiProblem'
import type {
  WikiPreview,
  WikiReceipt,
  WikiStep,
  WikiWrite,
  WikiWriteKind,
  WikiWriteState
} from './wikiWrites'

type HeadingRef = Ref<HTMLHeadingElement>

function Heading({
  headingRef,
  children
}: {
  readonly headingRef?: HeadingRef | undefined
  readonly children: ReactNode
}) {
  return (
    <h3 className="tr-wiki-heading" ref={headingRef} tabIndex={-1}>
      {children}
    </h3>
  )
}

/** One name and its value. Nothing is shown for a value that the main process did not give. */
function Fact({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  if (children === null || children === '') return null
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Lines({ name, lines }: { readonly name: string; readonly lines: readonly string[] }) {
  if (lines.length === 0) return null
  return (
    <Fact name={name}>
      <ul>
        {lines.map((line, index) => (
          <li key={`${index}-${line}`}>{line}</li>
        ))}
      </ul>
    </Fact>
  )
}

function Technical({ preview }: { readonly preview: WikiPreview }) {
  return (
    <Disclosure label={wikiCopy.technical}>
      <dl className="tr-wiki-facts">
        <Fact name={wikiCopy.sourceHash}>{preview.sourceHash}</Fact>
        <Fact name={wikiCopy.contractHash}>{preview.contractHash}</Fact>
        {'pdf' in preview && preview.pdf && (
          <Fact name={wikiCopy.pdfHash}>{preview.pdf.sha256}</Fact>
        )}
        <Fact name={wikiCopy.previewId}>{preview.previewId}</Fact>
      </dl>
    </Disclosure>
  )
}

/** What the preview says. It does not tell which files are new, so neither does this. */
function PreviewFacts({ preview }: { readonly preview: WikiPreview }) {
  const isPromotion = 'arxivId' in preview
  return (
    <dl className="tr-wiki-facts">
      <Fact name={wikiCopy.destination}>
        {wikiCopy.destinations[isPromotion ? 'promotion' : 'inbox']}
      </Fact>
      {isPromotion ? (
        <>
          <Fact name={wikiCopy.level}>{preview.level}</Fact>
          <Fact name={wikiCopy.rationale}>{preview.routingRationale}</Fact>
          <Fact name={wikiCopy.pdf}>
            {preview.pdf && wikiCopy.pdfSize(preview.pdf.pageCount, preview.pdf.byteSize)}
          </Fact>
        </>
      ) : (
        <>
          <Fact name={wikiCopy.source}>{sourceName(preview.source as DiscoverySource)}</Fact>
          <Fact name={wikiCopy.kind}>{itemKindNames[preview.kind]}</Fact>
          <Fact name={wikiCopy.address}>{preview.url}</Fact>
        </>
      )}
      <Lines name={wikiCopy.intendedPaths} lines={preview.intendedPaths} />
      <Fact name={wikiCopy.evidence}>{evidenceText(preview.evidenceBoundary)}</Fact>
      <Fact name={wikiCopy.expiresAt}>{localTime(preview.expiresAt)}</Fact>
    </dl>
  )
}

function Receipt({
  kind,
  receipt,
  headingRef
}: {
  readonly kind: WikiWriteKind
  readonly receipt: WikiReceipt
  readonly headingRef?: HeadingRef
}) {
  const { status, createdPaths, updatedPaths, auditPath, blockers, summary, completedAt } = receipt
  const hasPaths = createdPaths.length + updatedPaths.length > 0
  return (
    <>
      <Heading headingRef={headingRef}>{receiptHeading(status, kind)}</Heading>
      {status !== 'skipped' && (
        <>
          {!hasPaths && <p>{wikiCopy.noPaths}</p>}
          <dl className="tr-wiki-facts">
            <Lines name={wikiCopy.createdPaths} lines={createdPaths} />
            <Lines name={wikiCopy.updatedPaths} lines={updatedPaths} />
            {status !== 'completed' && (
              <Lines
                name={wikiCopy.why}
                lines={[...new Set([summary, ...blockers])].filter((line) => line.trim())}
              />
            )}
            <Fact name={wikiCopy.audit}>{auditPath}</Fact>
            <Fact name={wikiCopy.completedAt}>{completedAt && localTime(completedAt)}</Fact>
            <Fact name={wikiCopy.receiptId}>{receipt.id}</Fact>
          </dl>
        </>
      )}
    </>
  )
}

/** Whether the paper is in the wiki now. This is what the user can check without a receipt. */
function WikiStatusFact({ arxivId }: { readonly arxivId: string }) {
  const { wikiStatus } = useServices()
  const match = useObservable(wikiStatus).get(arxivId)
  const problem = useWikiProblem(isWikiProblem(match))
  return <Fact name={wikiCopy.status}>{wikiMatchText(match, problem)}</Fact>
}

/** Nobody knows whether files were written. The paths are those of a preview, never a guess. */
function UnknownResult({
  write,
  paths = [],
  headingRef
}: {
  readonly write: WikiWrite
  readonly paths?: readonly string[]
  readonly headingRef: HeadingRef
}) {
  const { recheck } = useObservable(write)
  return (
    <>
      <Heading headingRef={headingRef}>{wikiCopy.noAnswer}</Heading>
      <dl className="tr-wiki-facts">
        <Lines name={wikiCopy.previewPaths} lines={paths} />
        {write.arxivId && <WikiStatusFact arxivId={write.arxivId} />}
      </dl>
      <Recheck write={write} state={recheck} />
    </>
  )
}

function Recheck({
  write,
  state
}: {
  readonly write: WikiWrite
  readonly state: WikiWriteState['recheck']
}) {
  return (
    <p className="tr-wiki-recheck">
      <LinkButton onClick={write.recheck}>{wikiStatusCopy.recheck}</LinkButton>
      <span role="status">
        {state === 'running' && wikiCopy.rechecking}
        {state === 'unchanged' && wikiCopy.recheckUnchanged}
      </span>
    </p>
  )
}

/** Steps with a heading that says what happened. The user did not press anything to get them. */
const TELLS: ReadonlySet<WikiStep['name']> = new Set([
  'not-prepared',
  'preview',
  'written',
  'no-answer'
])

/**
 * The button that was pressed goes away with its step, or can no longer be used, and the focus is
 * lost with it. A control that is still there keeps the focus.
 */
function useStepFocus(step: WikiStep, isUncertain: boolean) {
  const boxRef = useRef<HTMLDivElement>(null)
  /** The heading or the progress of the step. It goes away with the step. */
  const markRef = useRef<HTMLHeadingElement>(null)
  const { name } = step
  const isExpired = name === 'preview' && step.expired
  const state = isExpired ? 'expired' : name === 'start' && isUncertain ? 'uncertain' : name
  const shown = useRef<string>(state)
  useLayoutEffect(() => {
    if (shown.current === state) return
    shown.current = state
    const focused = document.activeElement
    const isLost = !focused || focused === document.body || focused.matches(':disabled')
    const isOnTitle = focused?.matches('.tr-dialog-title h2') === true
    if (isLost || (isOnTitle && TELLS.has(name))) (markRef.current ?? boxRef.current)?.focus()
  }, [state, name])
  return { boxRef, markRef }
}

/** The steps of one write: explanation, preview, question of the system, result. */
export function WikiDialog({
  write,
  onClose
}: {
  readonly write: WikiWrite
  readonly onClose: () => void
}) {
  const { step, title, last, lastUnknown, lastFailed, ending, recheck } = useObservable(write)
  const { boxRef, markRef } = useStepFocus(step, lastUnknown || lastFailed)
  const { kind, target } = write
  const progress = (text: string, isMark = true) => (
    <LoadingLine>
      <span className="tr-wiki-progress" ref={isMark ? markRef : null} tabIndex={-1}>
        {text}
      </span>
    </LoadingLine>
  )
  const closeButton = <Button onClick={onClose}>{wikiCopy.close}</Button>
  const cancelButton = <Button onClick={onClose}>{wikiCopy.cancel}</Button>

  /** Beside the buttons, so that they are always in view together. Kept until the confirmation. */
  const reminder = (lastUnknown || lastFailed) && (
    <p className="tr-wiki-reminder">{wikiCopy.checkFirst}</p>
  )
  /** The download and Codex start with the button beside it. */
  const cost = kind === 'promotion' && <p>{wikiCopy.cost}</p>

  const content = (): { readonly body: ReactNode; readonly actions: ReactNode } => {
    switch (step.name) {
      case 'reading':
        return { body: progress(wikiCopy.reading), actions: cancelButton }
      case 'start':
        return {
          body: (
            <>
              {(last || lastUnknown) && (
                <section className="tr-wiki-last" aria-label={wikiCopy.lastResult}>
                  <Heading>{wikiCopy.lastResult}</Heading>
                  {last ? (
                    <Receipt kind={kind} receipt={last} headingRef={markRef} />
                  ) : (
                    <UnknownResult write={write} headingRef={markRef} />
                  )}
                </section>
              )}
              {lastFailed && (
                <>
                  <Notice>{wikiCopy.lastFailed}</Notice>
                  <Recheck write={write} state={recheck} />
                </>
              )}
              {ending && progress(wikiCopy.ending, false)}
            </>
          ),
          actions: (
            <>
              {reminder}
              {cost}
              {last || lastUnknown ? closeButton : cancelButton}
              <Button primary disabled={ending || recheck === 'running'} onClick={write.prepare}>
                {last || lastUnknown ? wikiCopy.prepareNew : wikiCopy.prepare}
              </Button>
            </>
          )
        }
      case 'preparing':
        return {
          body: progress(ending ? wikiCopy.ending : wikiCopy.preparing),
          actions: (
            <>
              {reminder}
              {cancelButton}
            </>
          )
        }
      case 'not-prepared':
        return {
          body: (
            <>
              <Heading headingRef={markRef}>{wikiCopy.notPrepared}</Heading>
              <p>{wikiCopy.reasons[step.reason]}</p>
            </>
          ),
          actions:
            step.reason === 'changed' ? (
              closeButton
            ) : (
              <>
                {reminder}
                {cost}
                {closeButton}
                <Button primary onClick={write.prepare}>
                  {wikiCopy.retry}
                </Button>
              </>
            )
        }
      case 'preview': {
        const { preview, expired } = step
        if (preview.previewId === null)
          return {
            body: (
              <>
                <Heading headingRef={markRef}>{wikiCopy.blockedHeading}</Heading>
                <dl className="tr-wiki-facts">
                  <Lines name={wikiCopy.why} lines={preview.blockers} />
                </dl>
                <Technical preview={preview} />
              </>
            ),
            actions: closeButton
          }
        return {
          body: (
            <>
              <Heading headingRef={markRef}>{wikiCopy.previewHeading}</Heading>
              {expired && <Notice>{wikiCopy.expired}</Notice>}
              <PreviewFacts preview={preview} />
              <Technical preview={preview} />
            </>
          ),
          actions: (
            <>
              {reminder}
              {expired && cost}
              {cancelButton}
              {expired && <Button onClick={write.prepare}>{wikiCopy.prepareAgain}</Button>}
              <Button primary disabled={expired} onClick={write.confirm}>
                {wikiCopy.confirm[kind]}
              </Button>
            </>
          )
        }
      }
      case 'writing':
        return { body: progress(wikiCopy.writing), actions: null }
      case 'written':
        return {
          body: <Receipt kind={kind} receipt={step.receipt} headingRef={markRef} />,
          actions: closeButton
        }
      case 'no-answer':
        return {
          body: (
            <UnknownResult write={write} paths={step.preview.intendedPaths} headingRef={markRef} />
          ),
          actions: closeButton
        }
    }
  }
  const { body, actions } = content()
  return (
    <>
      <div className="tr-wiki-item">
        <p>{title}</p>
        {target.externalId && <small>{paperNumber(target.externalId)}</small>}
      </div>
      <div className="tr-wiki-step" ref={boxRef} tabIndex={-1}>
        {body}
      </div>
      {actions && <div className="tr-wiki-actions">{actions}</div>}
    </>
  )
}
