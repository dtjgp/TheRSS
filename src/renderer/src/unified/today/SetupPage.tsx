import { useState, type ReactNode, type Ref } from 'react'
import { Button, StateBlock } from '../components/controls'
import { setupCopy, setupMessages } from '../copy/common'
import type { SetupOutcome, SetupView, TodayController } from './types'

interface SetupAction {
  readonly label: string
  readonly run: () => Promise<SetupOutcome>
}

type SetupActions = Pick<
  TodayController,
  'chooseFolder' | 'acceptEnvironmentFolder' | 'confirmFolder' | 'enableModule' | 'retry'
>

function actionsFor(view: SetupView, controller: SetupActions): readonly SetupAction[] {
  const retry = async (): Promise<SetupOutcome> => {
    controller.retry()
    return 'done'
  }
  const chooseOther = view.canChoose
    ? [{ label: setupCopy.chooseOther, run: controller.chooseFolder }]
    : []
  switch (view.reason) {
    case 'unconfigured':
      return [{ label: setupCopy.choose, run: controller.chooseFolder }]
    case 'environment':
      return [{ label: setupCopy.useEnvironment, run: controller.acceptEnvironmentFolder }]
    case 'unavailable':
      return [{ label: setupCopy.recheck, run: retry }, ...chooseOther]
    case 'replaced':
      return [{ label: setupCopy.confirm, run: controller.confirmFolder }, ...chooseOther]
    case 'daily-off':
      return [{ label: setupCopy.enableDaily, run: controller.enableModule }]
    case 'weekly-off':
      return [{ label: setupCopy.enableWeekly, run: controller.enableModule }]
    case 'config-error':
      return [{ label: setupCopy.retry, run: retry }]
  }
}

/** First use and every folder problem. Nothing is read from the folder while this page is shown. */
export function SetupPage({
  view,
  controller,
  headingRef,
  returnButton
}: {
  readonly view: SetupView
  readonly controller: SetupActions
  readonly headingRef?: Ref<HTMLHeadingElement>
  /** Above the message, when the user came from another page. */
  readonly returnButton?: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const message = setupMessages[view.reason]
  const start = async (action: SetupAction) => {
    setBusy(true)
    setFailed(false)
    try {
      setFailed((await action.run()) === 'failed')
    } finally {
      setBusy(false)
    }
  }
  const showPath = view.reason === 'environment' || view.reason === 'replaced'
  return (
    <section className="tr-pane" aria-label={message.heading}>
      <div className="tr-scroll">
        {returnButton}
        <StateBlock
          heading={message.heading}
          text={message.text}
          {...(headingRef ? { headingRef } : {})}
        >
          {showPath && view.path && <p className="tr-path">{view.path}</p>}
          <div className="tr-state-actions">
            {actionsFor(view, controller).map((action, index) => (
              <Button
                key={index}
                primary={index === 0}
                disabled={busy}
                onClick={() => void start(action)}
              >
                {action.label}
              </Button>
            ))}
          </div>
          {failed && (
            <p className="tr-error" role="alert">
              {setupCopy.notSaved}
            </p>
          )}
        </StateBlock>
      </div>
    </section>
  )
}
