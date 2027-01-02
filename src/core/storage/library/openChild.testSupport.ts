import { join } from 'node:path'
import Database from 'better-sqlite3'
import { Library } from './library'

/**
 * A separate process that opens the library of the folder in its first argument. With a second
 * argument it ends itself without any cleanup after that step. It starts when its input ends.
 */
const [userData = '', killAfter] = process.argv.slice(2)
const database = new Database(join(userData, 'therss.sqlite'))
process.stdin.on('end', () => {
  Library.open(database, {
    userData,
    check: () => {},
    onStep: (step) => {
      if (step === killAfter) process.kill(process.pid, 'SIGKILL')
    }
  })
  database.close()
})
process.stdin.resume()
process.stdout.write('ready')
