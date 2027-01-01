/** What the test package changes in the packaging settings of `package.json`. */
export const testPackageConfig: {
  readonly appId: string
  readonly productName: string
  readonly directories: { readonly output: string }
  readonly extraMetadata: { readonly name: string; readonly therssPackage: string }
}
