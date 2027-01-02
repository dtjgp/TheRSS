import { useAppServices, useObservable } from '../app/services'
import { useSurface } from '../app/surface'
import { Button } from '../components/controls'
import { shellCopy } from '../copy/common'

/** The way back from a source edition or a record; on every other page it shows nothing. */
export function ReturnButton() {
  const { shell } = useAppServices()
  const { returnTo, record } = useObservable(shell)
  const { id } = useSurface()
  if (!returnTo || id !== (record ? 'record' : 'today')) return null
  return (
    <Button onClick={shell.goBack}>
      {returnTo.kind === 'weekly' ? shellCopy.backToWeekly : shellCopy.back}
    </Button>
  )
}
