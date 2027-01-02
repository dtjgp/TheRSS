import { z } from 'zod'
import {
  invalidProviderFields,
  ProviderKeyUnreadableError,
  ProviderRefusedError,
  type ProviderService
} from '../core/models/providerService'
import { isPlainAddress } from '../core/security/providerUrl'
import type { StillWanted } from '../core/stillWanted'
import type { ModelProviderSummary, ProviderConnectionResult } from '../shared/models'
import {
  FAILED,
  NOT_SAVED,
  UNKNOWN,
  fieldsWithKey,
  type SaveProviderResult,
  type UnifiedApi
} from '../shared/unifiedSettings'
import { NotInTrialError } from './notInTrial'

export interface ProviderHandlerOptions {
  readonly provider: ProviderService
  readonly test: (
    profile: Awaited<ReturnType<ProviderService['getExecutionProfile']>>
  ) => Promise<ProviderConnectionResult>
  readonly stillWanted: StillWanted
}

export type ProviderHandlers = Pick<
  UnifiedApi,
  'saveProvider' | 'testProvider' | 'clearProviderKey'
>

/** Only the kinds of the values. What they contain is judged for each field. */
const inputSchema = z.strictObject({
  name: z.string(),
  protocol: z.enum(['openai-compatible', 'anthropic-compatible']),
  baseUrl: z.string(),
  model: z.string(),
  apiKey: z.string().optional()
})

type Refused = Extract<SaveProviderResult, { readonly status: 'refused' }>
const refused = (reason: Refused['reason'], fields: Refused['fields'] = []): Refused => ({
  ...{ status: 'refused', reason, fields }
})

/** What the unified page may see of the stored service. An unsafe old address is not shown. */
export const summaryForPage = (summary: ModelProviderSummary): ModelProviderSummary =>
  isPlainAddress(summary.baseUrl) ? summary : { ...summary, baseUrl: '' }

/**
 * The model service of one window. Its input can have the key anywhere, and Electron prints the
 * error of a handler, so nothing here throws and a reply never has a value of the input that was
 * refused. Contract: M4_CONTRACT.md, section 9.
 */
export function createProviderHandlers({
  provider,
  test,
  stillWanted
}: ProviderHandlerOptions): ProviderHandlers {
  return {
    saveProvider: async (candidate) => {
      const parsed = inputSchema.safeParse(candidate)
      if (!parsed.success) return refused('invalid')
      const input = parsed.data
      const withKey = fieldsWithKey(input)
      if (withKey.length > 0) return refused('contains-key', withKey)
      const invalid = new Set(invalidProviderFields(input))
      if (!isPlainAddress(input.baseUrl)) invalid.add('baseUrl')
      if (invalid.size > 0) return refused('invalid', [...invalid])

      let isWriting = false
      try {
        const saved = await provider.save(input, undefined, stillWanted, () => (isWriting = true))
        return { status: 'saved', provider: summaryForPage(saved) }
      } catch (error) {
        if (error instanceof NotInTrialError) return refused('trial')
        if (error instanceof ProviderRefusedError)
          return refused(error.reason, error.reason === 'key-required' ? ['apiKey'] : [])
        return isWriting ? UNKNOWN : NOT_SAVED
      }
    },

    testProvider: async () => {
      try {
        const stored = provider.getSummary()
        if (!stored || !isPlainAddress(stored.baseUrl))
          return { status: 'refused', reason: 'no-provider' }
        const profile = await provider.getExecutionProfile(stillWanted)
        if (!stillWanted()) return FAILED
        const { status, testedAt } = await test(profile)
        return { status, testedAt }
      } catch (error) {
        if (error instanceof NotInTrialError) return { status: 'refused', reason: 'trial' }
        // A window that was left gets no reason.
        if (error instanceof ProviderKeyUnreadableError && stillWanted())
          return { status: 'refused', reason: 'key-unreadable' }
        return FAILED
      }
    },

    clearProviderKey: async () => {
      let isWriting = false
      try {
        if (!provider.getSummary()) return NOT_SAVED
        const cleared = await provider.clearCredential(
          undefined,
          stillWanted,
          () => (isWriting = true)
        )
        return { status: 'cleared', provider: summaryForPage(cleared) }
      } catch {
        return isWriting ? UNKNOWN : NOT_SAVED
      }
    }
  }
}
