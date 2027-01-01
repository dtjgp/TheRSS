/**
 * The writes into the wiki that the user confirmed. Each one goes on until its cleanup ends, also
 * after its window closed, and the application waits for all of them before it closes the database.
 * Contract: M4_CONTRACT.md, section 10.
 */
export interface ConfirmedWrites {
  /** Registers the write in this turn, before the write starts. */
  run<T>(write: () => Promise<T>): Promise<T>
  /** When no registered write is left. It never fails. */
  settled(): Promise<void>
}

export function createConfirmedWrites(): ConfirmedWrites {
  const running = new Set<Promise<void>>()
  return {
    async run(write) {
      let end!: () => void
      const ended = new Promise<void>((resolve) => (end = resolve))
      running.add(ended)
      try {
        return await write()
      } finally {
        running.delete(ended)
        end()
      }
    },
    async settled() {
      while (running.size > 0) await Promise.all(running)
    }
  }
}
