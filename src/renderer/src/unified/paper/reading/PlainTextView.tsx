import { useState } from 'react'
import { Button } from '../../components/controls'
import { detailCopy } from '../../copy/detail'

const copy = detailCopy.reading

/** The text of one paper in a dialog. The message stays here, because the dialog hides the bar. */
export function PlainTextView({ text }: { readonly text: string }) {
  const [outcome, setOutcome] = useState<'copied' | 'notCopied' | null>(null)
  const copyText = async () => {
    setOutcome(null)
    try {
      await navigator.clipboard.writeText(text)
      setOutcome('copied')
    } catch {
      setOutcome('notCopied')
    }
  }
  return (
    <>
      <div className="tr-plain-text-actions">
        <Button primary onClick={() => void copyText()}>
          {copy.copy}
        </Button>
        <span className="tr-secondary" role="status">
          {outcome && copy[outcome]}
        </span>
      </div>
      <pre className="tr-plain-text">{text}</pre>
    </>
  )
}
