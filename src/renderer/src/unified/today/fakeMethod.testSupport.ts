export interface PendingCall<A, R> {
  readonly args: A
  readonly reply: (value: R) => void
  readonly fail: (error?: unknown) => void
}

/** One interface method. It answers with `auto`, or waits for the test when `auto` is null. */
export class FakeMethod<A, R> {
  readonly calls: PendingCall<A, R>[] = []
  constructor(public auto: ((args: A) => R | Promise<R>) | null) {}

  get count(): number {
    return this.calls.length
  }
  get last(): PendingCall<A, R> {
    const call = this.calls.at(-1)
    if (!call) throw new Error('The method was not called')
    return call
  }
  readonly invoke = (args: A): Promise<R> => {
    let resolve!: (value: R | Promise<R>) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<R>((onReply, onFail) => {
      resolve = onReply
      reject = onFail
    })
    this.calls.push({
      args,
      reply: resolve,
      fail: (error = new Error('SQLITE_IOERR /Users/someone/private')) => reject(error)
    })
    if (this.auto) resolve(Promise.resolve(args).then(this.auto))
    return promise
  }
}

export const refuse = (): never => {
  throw new Error('SQLITE_IOERR /Users/someone/private')
}

/** Lets every settled promise of the controller, the queue and the store run. */
export const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
