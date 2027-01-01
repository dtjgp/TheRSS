import { argv } from 'node:process'
import Database from 'better-sqlite3'
import { ResearchRepository } from '../../src/core/storage/researchRepository'

/**
 * A program of its own, started by `createOldDatabase`: it makes the old tables in a new database
 * file. Playwright cannot load the repository, because that reads a JSON module.
 */
const database = new Database(argv[2]!)
new ResearchRepository(database)
database.close()
