import type { TheRSSApi } from '../../../../shared/api'
import type {
  AnalysisRunner,
  LocalAgentStatus,
  ModelProviderSummary
} from '../../../../shared/models'
import { SIMULATED_PREFIX, type DefaultRunner } from '../../../../shared/unifiedSettings'
import { runnerCopy } from '../copy/common'
import { Published, type Observable } from './observable'

/** The two texts are read again at each use, because the snapshot outlives a change of the language. */
export interface RunnerChoice {
  readonly id: AnalysisRunner
  readonly name: string
  readonly available: boolean
  /** What the runner is, or why it cannot be used. */
  readonly detail: string
}

export interface RunnerSnapshot {
  readonly phase: 'loading' | 'ready' | 'failed'
  /** Null when nothing is known yet or no runner is available. */
  readonly current: AnalysisRunner | null
  readonly runners: readonly RunnerChoice[]
}

export interface RunnerStore extends Observable<RunnerSnapshot> {
  readonly refresh: () => void
  readonly choose: (runner: AnalysisRunner) => void
  /** The settings have another default now. It replaces the choice that was made before. */
  readonly setDefault: (runner: DefaultRunner) => void
}

function nameOf(id: AnalysisRunner, given: string | undefined): string {
  return given?.startsWith(SIMULATED_PREFIX) ? given : runnerCopy.names[id]
}

/** In the order in which the first available one is chosen. */
function choicesFrom(
  provider: ModelProviderSummary | null,
  agents: readonly LocalAgentStatus[]
): readonly RunnerChoice[] {
  return [
    {
      id: 'model-provider',
      get name() {
        return nameOf('model-provider', provider?.name)
      },
      available: provider !== null,
      get detail() {
        return provider ? runnerCopy.provider(provider.name, provider.model) : runnerCopy.noProvider
      }
    },
    ...(['claude', 'codex'] as const).map((id) => {
      const agent = agents.find(({ runner }) => runner === id)
      const available = agent?.available === true
      return {
        id,
        get name() {
          return nameOf(id, agent?.label)
        },
        available,
        get detail() {
          return available ? runnerCopy.agent : runnerCopy.noAgent
        }
      }
    })
  ]
}

/**
 * The default of the settings is the first choice; when it is automatic, the runner of the last
 * search. After that only the user changes it, also when it cannot be used any more, because another
 * runner has other costs and sends the text to another service.
 */
export function createRunnerStore(
  api: Pick<TheRSSApi, 'getModelProvider' | 'getLocalAgentStatuses' | 'getLatestDiscover'>,
  readDefault: () => Promise<DefaultRunner> = async () => 'auto'
): RunnerStore {
  const published = new Published<RunnerSnapshot>({ phase: 'loading', current: null, runners: [] })
  const change = (next: Partial<RunnerSnapshot>) =>
    published.publish({ ...published.getSnapshot(), ...next })
  let requests = 0
  let preferred: DefaultRunner | null = null

  const refresh = async () => {
    const request = ++requests
    if (published.getSnapshot().phase === 'failed') change({ phase: 'loading' })
    try {
      const [provider, agents, latest, stored] = await Promise.all([
        api.getModelProvider(),
        api.getLocalAgentStatuses(),
        published.getSnapshot().current === null ? api.getLatestDiscover() : null,
        readDefault()
      ])
      if (request !== requests) return
      const runners = choicesFrom(provider, agents)
      preferred ??= stored
      const current =
        published.getSnapshot().current ??
        (preferred === 'auto' ? null : preferred) ??
        latest?.runner ??
        runners.find(({ available }) => available)?.id ??
        null
      change({ phase: 'ready', runners, current })
    } catch {
      if (request === requests) change({ phase: 'failed' })
    }
  }

  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    refresh: () => void refresh(),
    choose: (current) => change({ current }),
    setDefault: (runner) => {
      preferred = runner
      // Nobody has asked for the runners yet; the first answer has the default.
      if (requests === 0) return
      if (runner !== 'auto') return change({ current: runner })
      change({ current: null, phase: 'loading' })
      void refresh()
    }
  }
}
