import {
  DISCOVER_PERSONALIZATION_PROMPT_MAX_LENGTH,
  discoverPersonalizationPromptSchema,
  type DiscoverPersonalizationSettings
} from '../../../../../shared/personalization'
import type { UnifiedServices } from '../../app/services'
import { createStored, type Stored } from './stored'

export const MAX_INTERESTS = DISCOVER_PERSONALIZATION_PROMPT_MAX_LENGTH

/** The spaces around the text are not stored, so they do not count. */
export const interestsLength = (text: string): number => text.trim().length

export function interestsProblem(text: string): 'long' | 'characters' | null {
  if (interestsLength(text) > MAX_INTERESTS) return 'long'
  return discoverPersonalizationPromptSchema.safeParse(text).success ? null : 'characters'
}

export interface InterestsStore extends Stored<DiscoverPersonalizationSettings> {
  /** Stores the text once. An empty one clears what is stored. */
  readonly save: (text: string) => Promise<void>
}

export function createInterests({ api, forms, settingWrites }: UnifiedServices): InterestsStore {
  const stored = createStored(() => api.getDiscoverPersonalizationSettings())
  const reread = async () => {
    const isRead = await stored.read()
    const prompt = stored.getSnapshot().value?.prompt ?? ''
    // It was stored after all, so there is nothing left to save.
    if (isRead && forms.getSnapshot().interests?.trim() === prompt) forms.set('interests', null)
    return isRead
  }
  return {
    ...stored,
    save: async (text) => {
      const write = async () => {
        // An error can come after the write, so its result is unknown.
        stored.put(await api.saveDiscoverPersonalizationPrompt(text.trim()))
        forms.set('interests', null)
        return { status: 'saved' } as const
      }
      await settingWrites.run('interests', { item: 'interests', write, reread })
    }
  }
}
