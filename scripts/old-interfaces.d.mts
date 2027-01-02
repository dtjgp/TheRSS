export interface Finding {
  file: string
  reason: string
}
export const OLD_NAMES_IN_DOCUMENTS: string[]
export const IS_ENFORCED: boolean
export const OLD_METHODS: readonly string[]
export const DEPENDENCY_MODULES: readonly string[]
export const EXCEPTIONS: readonly {
  name: string
  form: RegExp
  reason: string
  counts: Readonly<Record<string, number>>
}[]
export function digestOf(text: string): string
export function findInSource(root: string, files: readonly string[]): Finding[]
export function repositoryFiles(root: string): string[]
export function findInPackage(application: string): Finding[]
export function describeFindings(found: readonly Finding[]): string
