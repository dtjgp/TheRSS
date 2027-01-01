import type { LibrarySnapshot } from './library'

/** `unread`: a call had no answer, so nobody knows what the library has. */
export type LibraryPhase = 'opening' | 'failed' | 'unread' | 'ready'

export const libraryPhase = ({ status, unread }: LibrarySnapshot): LibraryPhase =>
  status === null ? (unread ? 'unread' : 'opening') : status.phase
