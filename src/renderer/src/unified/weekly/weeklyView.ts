import type { ReportPaper } from '../../../../shared/reportReader'

export interface PaperGroup {
  readonly priority: ReportPaper['priority']
  readonly papers: readonly ReportPaper[]
}

const PRIORITIES: readonly ReportPaper['priority'][] = [
  'direct',
  'adjacent',
  'weak',
  'unclassified'
]

/** The papers by relevance, in the order of the report inside each group. */
export const groupPapers = (papers: readonly ReportPaper[]): readonly PaperGroup[] =>
  PRIORITIES.map((priority) => ({
    priority,
    papers: papers.filter((paper) => paper.priority === priority)
  })).filter((group) => group.papers.length > 0)

/** The editions before and after a date, which itself can have left the list. Newest first. */
export function neighborEditions(
  dates: readonly string[],
  date: string | null
): { readonly previous: string | null; readonly next: string | null } {
  if (date === null) return { previous: null, next: null }
  return {
    previous: dates.find((other) => other < date) ?? null,
    next: dates.findLast((other) => other > date) ?? null
  }
}
