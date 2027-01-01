import { describe, expect, it } from 'vitest'
import { analysisEvidence, isPaperL1PromptVersion } from './analysis'

/** Every version that a commit of this repository ever stored, and those of M5-0e. */
const VERSIONS = [
  ['llm-wiki-paper-l1-v1', 'abstract'],
  ['llm-wiki-paper-l1-v2', 'abstract'],
  ['llm-wiki-paper-l1-v3', 'abstract'],
  ['llm-wiki-paper-l1-v3-en', 'abstract'],
  // It was also used for papers, before they had a prompt of their own.
  ['discovery-analysis-v1', 'either'],
  ['discovery-analysis-v2', 'description'],
  ['discovery-analysis-v2-en', 'description']
] as const

describe('the version of an analysis prompt (LA12)', () => {
  it.each(VERSIONS)('%s says what the analysis was made from', (version, evidence) => {
    expect(analysisEvidence(version)).toBe(evidence)
    expect(isPaperL1PromptVersion(version)).toBe(evidence === 'abstract')
  })

  it.each(['', 'trial-v1', 'llm-wiki-paper-l1-v4', 'discovery-analysis-v2-fr', 'constructor'])(
    '%j is not known',
    (version) => {
      expect(analysisEvidence(version)).toBe('unknown')
      expect(isPaperL1PromptVersion(version)).toBe(false)
    }
  )
})
