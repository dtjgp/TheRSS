import { randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { writeSyntheticWikiVault } from '../../../scripts/synthetic-wiki-vault.mjs'
import type { TrialLaunch } from './guard'

export interface TrialFolder {
  readonly base: string
  readonly directory: string
  readonly profile: string
  readonly vault: string
  readonly stage: string
  readonly id: string
  readonly launch: TrialLaunch
}

/** Device and inode, as the script records them. */
async function folderIdentity(path: string): Promise<string> {
  const { dev, ino } = await lstat(path, { bigint: true })
  return `${dev}:${ino}`
}

/** A complete trial, as `scripts/trial-unified-ui.mjs` prepares it. The caller removes `base`. */
export async function createTrialFolder(): Promise<TrialFolder> {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'therss-guard-')))
  const directory = await mkdtemp(join(base, 'therss-unified-trial-'))
  const id = randomUUID()
  const [profile, vault, stage] = ['profile', 'vault', 'stage'].map((name) => join(directory, name))
  const folderIdentities: Record<string, string> = {}
  for (const path of [profile, vault, stage]) {
    await mkdir(path!, { mode: 0o700 })
    folderIdentities[basename(path!)] = await folderIdentity(path!)
  }
  await writeFile(
    join(directory, 'trial.json'),
    JSON.stringify({
      version: 1,
      id,
      state: 'prepared',
      directory,
      inode: String((await lstat(directory, { bigint: true })).ino),
      folderIdentities,
      log: join(directory, 'trial.log'),
      keep: false
    })
  )
  await writeSyntheticWikiVault(vault!)
  await writeFile(join(vault!, '.therss-trial'), id)
  return {
    base,
    directory,
    profile: profile!,
    vault: vault!,
    stage: stage!,
    id,
    launch: {
      packaged: false,
      env: { THERSS_TRIAL_FIXTURES: '1', THERSS_LLM_WIKI_PATH: vault! },
      argv: ['electron', `--user-data-dir=${profile!}`, '.', `--therss-trial-id=${id}`],
      userData: profile!,
      sessionData: profile!,
      appData: join(base, 'Application Support'),
      temporary: base
    }
  }
}
