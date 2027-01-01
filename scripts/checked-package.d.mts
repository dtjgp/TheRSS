/** The binding outside the archive of a package. */
export function unpackedBinding(bundle: string): string

export type PackageCheck =
  | { bundle: string; expected: string; keep: boolean }
  | { input: string; fsat: string; keep: boolean }
/** Throws unless the package is completely named, or not named at all. */
export function packageCheckArguments(given: readonly string[], project: string): PackageCheck

/** Throws when the package is not the expected one, before or after `run`. */
export function withUnchangedPackage<T>(
  checked: { bundle: string; expected: string },
  run: () => Promise<T>
): Promise<T>

export function packageVariant(given: {
  bundle: string
  folder: string
  change: (binding: string) => void
}): string
