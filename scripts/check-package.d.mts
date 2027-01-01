export function decodePng(png: Buffer): { width: number; height: number; pixels: Buffer }
export function icnsEntry(icns: Buffer, type: string): Buffer
interface IconDigests {
  source: string
  icon: string
}
export function iconRecord(root: string): { found: IconDigests; recorded: IconDigests }
export function packageVersions(
  application: string,
  information: { CFBundleShortVersionString?: string; CFBundleVersion?: string }
): (string | null)[]
