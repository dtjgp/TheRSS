import { useEffect } from 'react'
import type { AppCommand } from '../../../../shared/ipc'
import { currentSelection } from '../app/selection'
import type { UnifiedServices } from '../app/services'
import { commandCopy } from '../copy/search'
import { messageCopy } from '../copy/common'
import { isSearchOpen, openSearch, resumeSearch } from '../search/openSearch'
import { guardTextHistory, isTextField } from './textHistory'

function saveSelected({ notify }: UnifiedServices): void {
  const selection = currentSelection()
  if (!selection) notify({ text: () => commandCopy.selectFirst })
  // Nothing can switch a mark while it is not known.
  else if (!selection.toggleSave) notify({ text: () => messageCopy.recordUnknown })
  else selection.toggleSave()
}

function dismissSelected({ notify }: UnifiedServices): void {
  const selection = currentSelection()
  if (!selection) notify({ text: () => commandCopy.selectFirst })
  else if (selection.dismiss) selection.dismiss()
  else notify({ text: () => messageCopy.recordUnknown })
}

/** Only opens the tab: an analysis can cost money, so the user starts it there. */
function analyzeSelected({ notify }: UnifiedServices): void {
  const selection = currentSelection()
  if (selection?.analyze) selection.analyze()
  else notify({ text: () => commandCopy.selectFirst })
}

const PAPER_COMMANDS: Partial<Record<AppCommand, (services: UnifiedServices) => void>> = {
  'save-selected': saveSelected,
  'dismiss-selected': dismissSelected,
  'analyze-selected': analyzeSelected,
  'undo-triage': ({ undo }) => void undo.run()
}

/** These change the library, so during its pause they do nothing, like the buttons on the pages. */
const WRITES: ReadonlySet<AppCommand> = new Set([
  ...(['save-selected', 'dismiss-selected', 'undo-triage', 'undo'] as const)
])

function handle(command: AppCommand, services: UnifiedServices): void {
  if (command === 'open-local-search') return openSearch()
  const run = command === 'undo' ? PAPER_COMMANDS['undo-triage'] : PAPER_COMMANDS[command]
  if (!run) return
  const focused = document.activeElement
  // In a text field these keys edit text; the menu has its own way to undo it.
  if (isTextField(focused)) return
  // The list of the search covers the open paper, so nothing behind it may change.
  if (services.modal.getSnapshot().open || focused?.closest('.tr-search-area')) return
  if (focused === null || focused === document.body) {
    // The text undo of the same key can arrive later, and it changes the field with the focus.
    if (command === 'undo' ? isSearchOpen() : resumeSearch()) return
  }
  if (WRITES.has(command) && services.failedReadings.pause.getSnapshot().isOn) return
  run(services)
}

/** The menu commands, except those that open a page: the frame has them. */
export function useAppCommands(services: UnifiedServices): void {
  useEffect(() => services.api.onAppCommand((command) => handle(command, services)), [services])
  useEffect(guardTextHistory, [])
}
