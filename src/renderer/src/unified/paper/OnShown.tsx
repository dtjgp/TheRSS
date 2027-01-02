import { useEffect } from 'react'

/**
 * Is in the page only while the text beside it is. It names the object of that text, because the
 * page can already be about another object when it hears that the old text has gone.
 */
export function OnShown({
  id,
  onShown
}: {
  readonly id: string
  /** Null when the text is not on screen any more. */
  readonly onShown: (id: string | null) => void
}) {
  useEffect(() => {
    onShown(id)
    return () => onShown(null)
  }, [id, onShown])
  return null
}
