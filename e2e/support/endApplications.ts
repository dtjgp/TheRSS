import type { ChildProcess } from 'node:child_process'

/** A process of a test may still run, so nobody may remove its folder. */
export class StillRunning extends Error {}

interface Closable {
  process(): ChildProcess
  close(): Promise<void>
}
const hasEnded = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null

/** True when the step ends in this time, also with an error. */
async function endsWithin(step: Promise<unknown>, time: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<false>((done) => (timer = setTimeout(done, time, false)))
  try {
    return await Promise.race([step.then(() => true as const), late])
  } finally {
    clearTimeout(timer)
  }
}

/** Closes one application. When that fails, stops only its process, and still reports the failure. */
async function endOne(application: Closable, time: number): Promise<void> {
  const child = application.process()
  let failure: unknown = new Error('The application did not close in time.')
  try {
    if (await endsWithin(application.close(), time)) failure = null
  } catch (error) {
    failure = error
  }
  if (!hasEnded(child)) {
    failure ??= new Error('The application closed, but its process did not end.')
    const problems: unknown[] = []
    const report = (problem: unknown) => void problems.push(problem)
    let end = () => {}
    const exit = new Promise<void>((done) => (end = done))
    child.once('exit', end)
    child.on('error', report)
    try {
      child.kill('SIGKILL')
    } catch (problem) {
      report(problem)
    }
    await endsWithin(exit, time)
    child.removeListener('exit', end)
    child.removeListener('error', report)
    if (!hasEnded(child)) {
      const cause = problems.length > 0 ? new AggregateError([failure, ...problems]) : failure
      throw new StillRunning(`Process ${child.pid} did not end.`, { cause })
    }
  }
  if (failure) throw failure
}

/** Waits for the end of all applications of a test, and then reports what failed. */
export async function endApplications(
  starting: readonly Promise<Closable>[],
  time = 10_000
): Promise<void> {
  const results = await Promise.allSettled(
    starting.map(async (application) => endOne(await application, time))
  )
  const failures = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : []
  )
  const running = failures.find((failure) => failure instanceof StillRunning)
  if (running) throw running
  if (failures.length > 0) throw new AggregateError(failures, failures.map(String).join('\n'))
}
