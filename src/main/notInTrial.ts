export const NOT_IN_TRIAL = '试用中不提供'

/** A service that an isolated trial refuses. The class lets a handler tell it from a failure. */
export class NotInTrialError extends Error {
  constructor() {
    super(NOT_IN_TRIAL)
    this.name = 'NotInTrialError'
  }
}

export const refuseInTrial = (): Promise<never> => Promise.reject(new NotInTrialError())
