import type { AppDialog } from '../app/navigator'
import { helpCopy } from '../copy/help'
import { HelpDialog } from './HelpDialog'

/** The menu and the settings open the same dialog. */
export const openHelp = (shell: { readonly openDialog: (dialog: AppDialog) => void }): void =>
  shell.openDialog({ label: () => helpCopy.title, render: () => <HelpDialog /> })
