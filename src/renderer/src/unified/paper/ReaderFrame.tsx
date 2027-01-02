import type { ReactNode } from 'react'
import { IconButton } from '../components/controls'
import { readerCopy } from '../copy/common'
import { copyWithFormulas } from '../formula/copyFormulas'

/** The right-hand surface: a toolbar and one scrolling article. */
export function ReaderFrame({
  region,
  leading,
  steps,
  actions,
  focusMode,
  scrollKey,
  onClose,
  onToggleFocus,
  more,
  children
}: {
  readonly region: string
  /** Before the close button: the way back to another page. */
  readonly leading?: ReactNode
  readonly steps?: ReactNode
  readonly actions?: ReactNode
  readonly focusMode: boolean
  /** A new key starts at the top; the same key keeps the position. */
  readonly scrollKey: string
  readonly onClose: () => void
  readonly onToggleFocus: () => void
  readonly more?: ReactNode
  readonly children: ReactNode
}) {
  return (
    <section className="tr-pane tr-reader" aria-label={region}>
      <div className="tr-reader-toolbar">
        {leading}
        <IconButton icon="close" label={readerCopy.close} onClick={onClose} />
        {steps}
        <span className="tr-spacer" />
        {actions}
        <IconButton
          icon={focusMode ? 'fullscreen_exit' : 'fullscreen'}
          label={focusMode ? readerCopy.leaveFocus : readerCopy.focus}
          onClick={onToggleFocus}
        />
        {more}
      </div>
      <div className="tr-scroll" key={scrollKey}>
        <article className="tr-article" onCopy={copyWithFormulas}>
          {children}
        </article>
      </div>
    </section>
  )
}
