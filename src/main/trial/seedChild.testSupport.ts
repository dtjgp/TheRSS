import Database from 'better-sqlite3'
import { seedOnce } from './seed'

/**
 * A separate process that writes the first data of a trial. With `kill` it ends itself after the
 * write and before the mark, without any cleanup.
 */
const [path = '', kill] = process.argv.slice(2)
const database = new Database(path)
database.exec('CREATE TABLE IF NOT EXISTS seeded (id INTEGER PRIMARY KEY)')
seedOnce(database, () => {
  database.exec('INSERT INTO seeded DEFAULT VALUES')
  if (kill) process.kill(process.pid, 'SIGKILL')
})
database.close()
