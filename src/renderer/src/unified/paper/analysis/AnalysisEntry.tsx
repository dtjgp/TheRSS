import { useId } from 'react'
import { analysisEvidence, isPaperL1PromptVersion } from '../../../../../shared/analysis'
import type { AnalysisArtifact } from '../../../../../shared/models'
import { SIMULATED_PREFIX } from '../../../../../shared/unifiedSettings'
import { SafeMarkdownBlocks } from '../../../reading/SafeMarkdownBlocks'
import { LoadingLine } from '../../components/controls'
import { Disclosure } from '../../components/Disclosure'
import { detailCopy } from '../../copy/detail'
import { readingCopy, runnerCopy } from '../../copy/common'
import { useFormulaRenderer } from '../../formula/renderFormula'
import { Icon } from '../../icons/Icon'
import { RetryButton } from '../RetryButton'
import type { AnalysisRecord } from './analysisRuns'

const copy = detailCopy.analysis
const LOCAL_AGENT = 'local-agent:'

/** The simulated services of the trial keep their own name. */
function runnerName({ providerId, providerName }: AnalysisArtifact): string {
  const id = providerId.slice(LOCAL_AGENT.length)
  const isLocal = providerId.startsWith(LOCAL_AGENT) && (id === 'claude' || id === 'codex')
  return isLocal && !providerName.startsWith(SIMULATED_PREFIX) ? runnerCopy.names[id] : providerName
}

/** The text of one analysis with its own formulas and, closed at first, where it comes from. */
function AnalysisText({ artifact }: { readonly artifact: AnalysisArtifact }) {
  const renderFormula = useFormulaRenderer(artifact.content)
  const names = copy.provenanceNames
  const provenance = [
    [names.runner, runnerName(artifact)],
    [names.model, artifact.model],
    [names.promptVersion, artifact.promptVersion],
    [names.sourceHash, artifact.sourceHash],
    [names.createdAt, copy.time(artifact.createdAt)]
  ]
  return (
    <div className="tr-reading">
      <SafeMarkdownBlocks
        content={artifact.content}
        labels={readingCopy.markdown}
        renderFormula={renderFormula}
      />
      <Disclosure label={copy.provenance}>
        <dl className="tr-provenance">
          {provenance.map(([name, value], index) => (
            <div key={index}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </Disclosure>
    </div>
  )
}

/** One stored analysis: a line that opens its text. */
export function AnalysisEntry({
  record,
  isPaper,
  version = null,
  open,
  onToggle,
  onRetry
}: {
  readonly record: AnalysisRecord
  /** Of the item, for the name until the analysis itself was read. */
  readonly isPaper: boolean
  /** The version of the paper that it was made from; null when that is not known. */
  readonly version?: string | null
  readonly open: boolean
  readonly onToggle: () => void
  /** Undefined when asking for this analysis alone cannot help. */
  readonly onRetry?: (() => void) | undefined
}) {
  const textId = useId()
  const { artifact, mark } = record
  const nameFor = (paper: boolean) => (paper ? copy.paperName : copy.otherName)
  const label = artifact
    ? copy.row(
        nameFor(isPaperL1PromptVersion(artifact.promptVersion)),
        version,
        copy.day(artifact.createdAt),
        runnerName(artifact)
      )
    : mark === 'mismatch'
      ? copy.unnamed
      : nameFor(isPaper)
  return (
    <li>
      <Icon name="description" />
      <div>
        <div className="tr-analysis-line">
          <button
            type="button"
            className="tr-line-choice"
            aria-expanded={open}
            aria-controls={open ? textId : undefined}
            onClick={onToggle}
          >
            {label}
          </button>
          {mark !== 'current' && <span className="tr-analysis-mark">{copy.marks[mark]}</span>}
          {mark === 'failed' && onRetry && <RetryButton onClick={onRetry} />}
        </div>
        {open && (
          <div id={textId}>
            {artifact && (
              <>
                <p className="tr-secondary">
                  {copy.evidence[analysisEvidence(artifact.promptVersion)]}
                </p>
                <AnalysisText artifact={artifact} />
              </>
            )}
            {!artifact && mark === 'checking' && <LoadingLine>{copy.loadingText}</LoadingLine>}
            {!artifact && mark === 'failed' && <p className="tr-secondary">{copy.unread}</p>}
            {!artifact && mark === 'gone' && <p className="tr-secondary">{copy.gone}</p>}
            {mark === 'mismatch' && <p className="tr-secondary">{copy.mismatch}</p>}
          </div>
        )}
      </div>
    </li>
  )
}
