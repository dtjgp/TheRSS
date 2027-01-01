import { z } from 'zod'

export interface ShareLinkRequest {
  readonly title: string
  readonly url: string
}

function isPlainHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.username === '' && url.password === ''
  } catch {
    return false
  }
}

export const shareLinkRequestSchema = z
  .object({
    title: z.string().min(1).max(1_000),
    url: z.string().max(2_048).refine(isPlainHttpsUrl, 'Only a plain https: link can be shared')
  })
  .strict()

/** `shown` means that the system menu opened, not that the link was shared. */
export const shareLinkResultSchema = z.object({ shown: z.boolean() }).strict()
