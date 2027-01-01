import type { DashboardItem } from './api'
import type { UiLanguage } from './unifiedSettings'

export const GENERIC_ANALYSIS_PROMPT_VERSION = 'discovery-analysis-v2'
export const PAPER_L1_ANALYSIS_PROMPT_VERSION = 'llm-wiki-paper-l1-v3'

/** The present prompts. A change of a prompt needs a new version of that language. */
export const ANALYSIS_PROMPT_VERSIONS = {
  zh: { paper: PAPER_L1_ANALYSIS_PROMPT_VERSION, other: GENERIC_ANALYSIS_PROMPT_VERSION },
  en: { paper: 'llm-wiki-paper-l1-v3-en', other: 'discovery-analysis-v2-en' }
} as const satisfies Readonly<Record<UiLanguage, Readonly<Record<'paper' | 'other', string>>>>

/** What an analysis was made from: `either` is an abstract or a description, and not which one. */
export type AnalysisEvidence = 'abstract' | 'description' | 'either' | 'unknown'

/** Every version that a stored analysis can have. A version is never taken out. */
const EVIDENCE: ReadonlyMap<string, AnalysisEvidence> = new Map([
  ['llm-wiki-paper-l1-v1', 'abstract'],
  ['llm-wiki-paper-l1-v2', 'abstract'],
  [ANALYSIS_PROMPT_VERSIONS.zh.paper, 'abstract'],
  [ANALYSIS_PROMPT_VERSIONS.en.paper, 'abstract'],
  // It was used for papers too, until they got a prompt of their own.
  ['discovery-analysis-v1', 'either'],
  [ANALYSIS_PROMPT_VERSIONS.zh.other, 'description'],
  [ANALYSIS_PROMPT_VERSIONS.en.other, 'description']
])

export function analysisEvidence(version: string): AnalysisEvidence {
  return EVIDENCE.get(version) ?? 'unknown'
}

export function isPaperL1PromptVersion(version: string): boolean {
  return analysisEvidence(version) === 'abstract'
}

export function isPaperAnalysisCandidate(item: Pick<DashboardItem, 'kind' | 'source'>): boolean {
  return item.kind === 'paper' || (item.kind === undefined && item.source === 'arxiv')
}
