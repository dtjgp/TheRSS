export interface PackageIdentity {
  readonly identifier: string | null
  readonly name: unknown
  /** Empty when the field is absent. */
  readonly productName: readonly unknown[]
  readonly mark: readonly unknown[]
}
export function packageIdentity(application: string): PackageIdentity
export const DEFAULT_PACKAGE: PackageIdentity
