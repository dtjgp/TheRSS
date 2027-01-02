import { realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'
import { refuse, statOf } from './libraryAccess'
import { userTemporaryFolder } from './macSystem'
import type { TrialLaunch } from './trial/guard'

/**
 * Which folders a start may use when it is not the normal one of a package. The variables of the
 * environment name the temporary folder, so another start could call the real data temporary. The
 * system says where that folder is, and no variable changes its answer.
 * Contract: M5_CONTRACT.md, section 7, and the first review of milestone 5-1b (R1, R2).
 */
type Place = Pick<TrialLaunch, 'env' | 'temporary' | 'appData'>

/** The path behind all links. The last folders do not need to exist. */
function realPlace(path: string): string {
  let existing = path
  const rest: string[] = []
  while (!statOf(existing)) {
    rest.unshift(basename(existing))
    existing = dirname(existing)
  }
  return join(realpathSync(existing), ...rest)
}

const isWithin = (parent: string, path: string): boolean =>
  path === parent || path.startsWith(parent + sep)

/** The folder of the installed application, whichever start asks. */
const realData = (appData: string): string => realPlace(join(appData, 'therss'))

/** Refuses a folder that is the one of the installed application, or in it, or around it. */
export function refuseRealData(folder: string, appData: string): void {
  const [place, data] = [realPlace(folder), realData(appData)]
  if (isWithin(place, data) || isWithin(data, place)) refuse('目录与正式的数据文件夹重叠')
}

/** Electron and Node.js each find their temporary folder with one of these. Returns the system's. */
export function checkTemporary({ env, temporary, appData }: Place): string {
  const root = userTemporaryFolder()
  for (const folder of [temporary, env.MAC_CHROMIUM_TMPDIR]) {
    if (folder === undefined) continue
    const place = isAbsolute(folder) && statOf(folder) ? realPlace(folder) : null
    if (!place || !isWithin(root, place) || isWithin(realData(appData), place))
      refuse('临时目录不在系统给当前用户的临时目录中')
  }
  return root
}
