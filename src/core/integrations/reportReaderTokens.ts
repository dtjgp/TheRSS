import { createHmac, randomBytes } from 'node:crypto'

/**
 * Opaque target tokens. A token is an HMAC-SHA256 under a per-process random key over the target
 * purpose, source root (path and identity), edition, relative target, file identity and content
 * hash. It reveals none of these to the renderer, cannot be precomputed outside this process, and
 * changes when any bound field changes. Tokens become invalid when the app restarts.
 */

const TOKEN_KEY = randomBytes(32)

export interface EditionTokenFields {
  readonly root: string
  readonly rootIdentity: string
  readonly kind: 'daily' | 'weekly'
  readonly date: string
  readonly format: 'json-v1' | 'markdown'
  readonly path: string
  readonly identity: string
  readonly sha256: string
}

export interface NoteTokenFields {
  readonly editionToken: string
  readonly arxivId: string
  readonly path: string
  readonly identity: string
  readonly sha256: string
}

function token(purpose: string, fields: object): string {
  const entries = Object.entries(fields).sort(([left], [right]) => (left < right ? -1 : 1))
  return createHmac('sha256', TOKEN_KEY)
    .update(JSON.stringify([purpose, entries]))
    .digest('hex')
}

export function editionToken(fields: EditionTokenFields): string {
  return token('therss-report-edition-v1', fields)
}

export function noteToken(fields: NoteTokenFields): string {
  return token('therss-report-note-v1', fields)
}
