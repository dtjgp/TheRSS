/** The interface to the main process keeps only the message of an error. */
export const hasMessage = (error: unknown, text: string): boolean =>
  error instanceof Error && error.message.endsWith(text)

/** The fixed text of `ProviderKeyUnreadableError`: the key is stored, but the system refused it. */
export const isKeyUnreadable = (error: unknown): boolean =>
  hasMessage(error, 'The stored provider key could not be read')
