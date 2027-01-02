import { useCallback, useRef, type KeyboardEvent, type RefObject } from 'react'
import { DISCOVER_SOURCE_IDS } from '../../../../shared/discover'
import { SOURCE_GROUPS } from '../../../../shared/sourceGroups'
import type { RunnerSnapshot, RunnerStore } from '../app/runners'
import { LinkButton } from '../components/controls'
import { isComposing } from '../components/keyboard'
import { useOnePress } from '../components/onePress'
import { blockMessage, discoverCopy } from '../copy/discover'
import { groupName, sourceName } from '../copy/sourceNames'
import { runnerCopy } from '../copy/common'
import { MAX_QUESTION } from './discoverController'
import { PickerItem, PickerMenu } from './PickerMenu'
import { searchBlock } from './resultList'
import type { DiscoverController, DiscoverState } from './types'

interface CardProps {
  readonly state: DiscoverState
  readonly controller: DiscoverController
  readonly runners: RunnerSnapshot
  readonly runnerStore: RunnerStore
}

function SourceMenu({ state, controller }: Pick<CardProps, 'state' | 'controller'>) {
  const { sources, selectedSources, run } = state
  return (
    <PickerMenu
      label={discoverCopy.sourceMenu}
      text={discoverCopy.sources(selectedSources, DISCOVER_SOURCE_IDS.length)}
      icon="tune"
      note={discoverCopy.onlyThisSearch}
      noteFirst
      disabled={run !== null || sources.phase !== 'ready'}
    >
      <PickerItem role="menuitem" onSelect={controller.selectAllSources}>
        {discoverCopy.allSources}
      </PickerItem>
      <PickerItem role="menuitem" onSelect={controller.restoreDefaultSources}>
        {discoverCopy.defaultSources}
      </PickerItem>
      {SOURCE_GROUPS.map(({ id, sources: group }) => (
        <div key={id} role="group" aria-label={groupName(id)}>
          <p className="tr-picker-caption" aria-hidden="true">
            {groupName(id)}
          </p>
          {group.map((source) => (
            <PickerItem
              key={source}
              role="menuitemcheckbox"
              checked={sources.selected.includes(source)}
              onSelect={() => controller.toggleSource(source)}
            >
              {sourceName(source)}
            </PickerItem>
          ))}
        </div>
      ))}
    </PickerMenu>
  )
}

/** Before the first reply the shared store has no names, so the usual one is shown. */
function runnerName({ current, runners }: RunnerSnapshot): string | null {
  if (current === null) return null
  return runners.find(({ id }) => id === current)?.name ?? runnerCopy.names[current]
}

function RunnerMenu({ state, runners, runnerStore }: Omit<CardProps, 'controller'>) {
  return (
    <PickerMenu
      label={discoverCopy.runnerMenu}
      text={discoverCopy.runner(runnerName(runners))}
      note={discoverCopy.mayCost}
      disabled={state.run !== null || runners.runners.length === 0}
      // A tool may have been installed since the last look. The choice itself does not change.
      onOpen={runnerStore.refresh}
    >
      {runners.runners.map(({ id, name, available, detail }) => (
        <PickerItem
          key={id}
          role="menuitemradio"
          checked={id === runners.current}
          disabled={!available}
          hint={detail}
          closes
          onSelect={() => runnerStore.choose(id)}
        >
          {name}
        </PickerItem>
      ))}
    </PickerMenu>
  )
}

/**
 * The one button for “search” and “cancel” is another element for each action, so the browser
 * makes no click of a press that began before the action changed. The new element takes the focus.
 */
function useReplacedButton(actionRef: RefObject<HTMLButtonElement | null>) {
  const hadFocus = useRef(false)
  return useCallback(
    (button: HTMLButtonElement) => {
      actionRef.current = button
      if (hadFocus.current) button.focus({ preventScroll: true })
      return () => {
        // React calls this while the old element is still in the page.
        hadFocus.current = document.activeElement === button
        actionRef.current = null
      }
    },
    [actionRef]
  )
}

/** The question, the sources and the way to make the plan. Only this card and Enter search. */
export function QuestionCard({
  actionRef,
  ...props
}: CardProps & {
  readonly actionRef: RefObject<HTMLButtonElement | null>
}) {
  const { state, controller, runners, runnerStore } = props
  const { draft, sources, run, settling, session, latest } = state
  const block = searchBlock({ question: draft.text, sources, runners })
  const canceling = run?.canceling === true
  const buttonRef = useReplacedButton(actionRef)
  // The question of the last search may still arrive.
  const isEarly = block === 'question' && draft.revision === 0 && latest === 'reading'

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || isComposing(event)) return
    event.preventDefault()
    if (!event.repeat) controller.submit()
  }
  // The second click of a double click meets the other meaning of the button.
  const onePress = useOnePress()
  const onAction = () => {
    if (run) controller.cancel()
    // A press that was meant for “cancel” must not start another search, which may cost money.
    else if (!settling) controller.submit()
  }
  return (
    <>
      <div className="tr-ask">
        <textarea
          className="tr-ask-question"
          aria-label={discoverCopy.question}
          placeholder={discoverCopy.placeholder}
          rows={session && run?.kind !== 'search' ? 1 : 2}
          maxLength={MAX_QUESTION}
          value={draft.text}
          onChange={(event) => controller.setQuestion(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="tr-ask-row">
          <SourceMenu {...props} />
          <RunnerMenu {...props} />
          <button
            key={run ? 'cancel' : settling ? 'settling' : 'search'}
            ref={buttonRef}
            type="button"
            className={run ? 'tr-button' : 'tr-button tr-button--primary'}
            disabled={!run && block !== null}
            aria-disabled={canceling || settling || undefined}
            {...onePress}
            onClick={onAction}
          >
            {!run ? discoverCopy.search : canceling ? discoverCopy.canceling : discoverCopy.cancel}
          </button>
        </div>
      </div>
      <div className="tr-ask-hints" role="status">
        {draft.text.length >= MAX_QUESTION && <p>{discoverCopy.questionLimit}</p>}
        {!run && block && !isEarly && (
          <p>
            {blockMessage(block, runnerName(runners) ?? '')}{' '}
            {block === 'sources-failed' && (
              <LinkButton onClick={controller.retrySources}>{discoverCopy.retry}</LinkButton>
            )}
            {block === 'runner-failed' && (
              <LinkButton onClick={runnerStore.refresh}>{discoverCopy.retry}</LinkButton>
            )}
          </p>
        )}
      </div>
    </>
  )
}
