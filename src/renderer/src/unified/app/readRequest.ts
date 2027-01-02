/** A wanted read. Replies count only while the request with this number is still the wanted one. */
export interface ReadRequest {
  readonly id: number
  /** False for a target chosen during a pause of the source; it is sent when the pause ends. */
  readonly sent: boolean
  /** The request already replaces one that an earlier configuration check voided. */
  readonly resent: boolean
}

/** The same target with a new number, so that the reply to the voided request is dropped. */
export function sendAgain<T extends ReadRequest>(request: T, id: number, checked: boolean): T {
  return { ...request, id, sent: true, resent: checked ? request.sent : request.resent }
}

/** Requests cannot be cancelled, so a reply or an error that is no longer valid is dropped. */
export async function listen<T>(options: {
  readonly call: () => Promise<T>
  readonly isValid: () => boolean
  readonly change: (step: () => void) => void
  readonly onReply: (value: T) => void
  readonly onFailure: () => void
}): Promise<void> {
  let settle = options.onFailure
  try {
    const value = await options.call()
    settle = () => options.onReply(value)
  } catch {
    // The raw error may contain paths or SQL. Only the fact of the failure is used.
  }
  if (options.isValid()) options.change(settle)
}
