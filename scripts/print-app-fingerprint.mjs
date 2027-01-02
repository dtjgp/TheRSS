/**
 * Prints the fingerprint of one application, as the installer writes it into its lock and receipt.
 * It only reads the files of the application:
 *
 *   node scripts/print-app-fingerprint.mjs "$HOME/Applications/TheRSS Dev.app"
 */
import { argv, stdout } from 'node:process'
import { bundleFingerprint } from './local-beta-installer.mjs'

const given = argv.slice(2)
if (given.length !== 1) throw new Error('Name one application')
stdout.write(`${await bundleFingerprint(given[0])}\n`)
