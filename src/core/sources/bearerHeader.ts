/**
 * The only place that puts the credential of a source into a header. The platform refuses a header
 * with a line break with an error that has the whole value, and nothing can find the second line of
 * a credential in such a text. So a value that cannot be one credential is refused here, before any
 * request, with words that have no part of it.
 */
export function bearerHeader(
  source: string,
  credential: string | undefined
): { readonly Authorization?: string } {
  const value = credential?.trim()
  if (!value) return {}
  if (/[\s\p{Cc}]/u.test(value))
    throw new Error(
      `The ${source} credential has a space, a line break or a control character in it. Nothing was requested.`
    )
  return { Authorization: `Bearer ${value}` }
}
