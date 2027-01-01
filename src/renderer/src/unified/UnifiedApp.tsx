import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { TheRSSApi } from '../../../shared/api'
import type { AppCommand } from '../../../shared/ipc'
import { canTakeFocus, focusPageTitle } from './app/focus'
import { surfaceOf, type MainPage, type SurfaceId } from './app/navigator'
import {
  createServices,
  ServicesContext,
  useAppServices,
  useObservable,
  type AppServices
} from './app/services'
import { followLeaving } from './commands/followLeaving'
import { useAppCommands } from './commands/useAppCommands'
import { Dialog } from './components/Dialog'
import { shellCopy, type PageId } from './copy/common'
import { textOf } from './copy/language'
import { useLanguage } from './copy/useLanguage'
import { DiscoverPage } from './discover/DiscoverPage'
import { openHelp } from './help/openHelp'
import { LibraryPage } from './library/LibraryPage'
import { ProjectPage } from './projects/ProjectPage'
import { RecordPage } from './search/RecordPage'
import { MessageBar } from './shell/MessageBar'
import { Navigation } from './shell/Navigation'
import { SettingsPage } from './settings/SettingsPage'
import { Surface } from './shell/Surface'
import { TopBar } from './shell/TopBar'
import { StatisticsPage } from './statistics/StatisticsPage'
import { TodayPage } from './today/TodayPage'
import { useReaderPageZoom } from './useReaderPageZoom'
import { WeeklyPage } from './weekly/WeeklyPage'

/** `useAppCommands` handles the commands that do not open a page. */
const COMMAND_PAGES: Partial<Record<AppCommand, PageId>> = {
  'show-today': 'today',
  'show-weekly': 'weekly',
  'show-discover': 'discover',
  'show-saved': 'library',
  'show-analytics': 'statistics'
}

type KeptPage = 'today' | 'weekly' | 'discover' | 'library'
const KEPT_PAGES: Readonly<Record<KeptPage, (props: { active: boolean }) => React.ReactNode>> = {
  today: TodayPage,
  weekly: WeeklyPage,
  discover: DiscoverPage,
  library: LibraryPage
}
const isKept = (page: MainPage): page is KeptPage => page in KEPT_PAGES

const hasWindowButtons = () => navigator.userAgent.includes('Mac')
/** The main process adds this to the address of an isolated trial. It only shows the banner. */
const isTrial = () => new URLSearchParams(window.location.search).get('trial') === '1'

/** Pages stay in the document after their first use; the record is in front of its page. */
function Pages({ active }: { readonly active: SurfaceId }) {
  const { today, weekly, shell } = useAppServices()
  const { page, projectId, record } = useObservable(shell)
  const [used, setUsed] = useState<readonly KeptPage[]>(['today'])
  if (isKept(page) && !used.includes(page)) setUsed([...used, page])
  const weeklyUsed = used.includes('weekly')
  useEffect(() => {
    today.start()
    return today.dispose
  }, [today])
  useEffect(() => {
    if (!weeklyUsed) return
    weekly.start()
    return weekly.dispose
  }, [weekly, weeklyUsed])
  return (
    <>
      {used.map((id) => {
        const Page = KEPT_PAGES[id]
        return (
          <Surface key={id} id={id} active={active === id}>
            <Page active={active === id} />
          </Surface>
        )
      })}
      {projectId !== null && (
        <Surface key={`project-${projectId}`} id="project" active={active === 'project'}>
          <ProjectPage projectId={projectId} />
        </Surface>
      )}
      {page !== 'project' && !isKept(page) && (
        <Surface key={page} id={page} active={active === page}>
          {page === 'settings' ? <SettingsPage /> : <StatisticsPage />}
        </Surface>
      )}
      {record && (
        <Surface key={`record-${record.id}`} id="record" active>
          <RecordPage target={record.target} workKey={record.workKey} />
        </Surface>
      )}
    </>
  )
}

/** Puts the focus back after a dialog or a return, and never leaves it on something hidden. */
function useFocusReturn(active: SurfaceId): void {
  const { shell } = useAppServices()
  const { dialog, focusReturn } = useObservable(shell)
  const dialogOpen = dialog !== null
  const handled = useRef({ active, focusReturn })
  useLayoutEffect(() => {
    if (dialogOpen) return
    const last = handled.current
    handled.current = { active, focusReturn }
    if (focusReturn && focusReturn !== last.focusReturn) {
      const { focus } = focusReturn
      if (canTakeFocus(focus)) focus.focus({ preventScroll: true })
      // The styles can hide a control, too: a narrow window has no list beside the reader.
      if (focus === null || document.activeElement !== focus) focusPageTitle()
    } else if (active !== last.active && !canTakeFocus(document.activeElement)) focusPageTitle()
  }, [active, dialogOpen, focusReturn])
}

function Frame() {
  const services = useAppServices()
  const { api, library, preferences, shell, today } = services
  const snapshot = useObservable(shell)
  const { page, projectId, focusMode, dialog } = snapshot
  const { latestUnread } = useObservable(today)
  // Its arrival also draws the times on all pages again, with the clock of the system.
  const isTestPackage = useObservable(preferences).environment?.mode === 'test-package'
  const active = surfaceOf(snapshot)
  const [collapsed, setCollapsed] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  useReaderPageZoom(rootRef)
  useFocusReturn(active)
  useAppCommands(services)
  useEffect(() => void preferences.first(), [preferences])
  useEffect(() => {
    library.start()
    window.addEventListener('focus', library.focused)
    return () => window.removeEventListener('focus', library.focused)
  }, [library])
  useEffect(
    () =>
      api.onAppCommand((command) => {
        const target = COMMAND_PAGES[command]
        if (target) shell.openPage(target)
        else if (command === 'open-settings') shell.openSettings()
        else if (command === 'open-help') openHelp(shell)
      }),
    [api, shell]
  )

  const classes = [
    'tr-frame',
    ...(collapsed ? ['tr-frame--collapsed'] : []),
    ...(focusMode ? ['tr-frame--focus'] : []),
    ...(hasWindowButtons() ? [] : ['tr-frame--no-window-buttons']),
    ...(isTrial() || isTestPackage ? ['tr-frame--trial'] : [])
  ]
  return (
    <div className={classes.join(' ')} ref={rootRef}>
      <div className="tr-behind-dialog" inert={dialog !== null}>
        <TopBar
          navigationExpanded={!collapsed}
          settingsOpen={page === 'settings'}
          onToggleNavigation={() => setCollapsed(!collapsed)}
          onOpenSettings={() => shell.openSettings()}
        />
        {isTrial() && <p className="tr-trial">{shellCopy.trial}</p>}
        {isTestPackage && <p className="tr-trial">{shellCopy.testPackage}</p>}
        <Navigation
          page={page}
          projectId={projectId}
          latestUnread={latestUnread}
          onOpen={shell.openPage}
          onOpenProject={shell.openProject}
        />
        <Pages active={active} />
      </div>
      {dialog && (
        <Dialog
          key={dialog.id}
          label={textOf(dialog.label)}
          canClose={() => !shell.modal.getSnapshot().locked}
          onClose={shell.closeDialog}
        >
          {dialog.render(shell.closeDialog)}
        </Dialog>
      )}
      <MessageBar />
    </div>
  )
}

/**
 * The unified interface: one window, one navigation, one main surface. `start.ts` gives the
 * services with which it already asked for the saved language. It also follows the questions about
 * leaving, from before the first frame; only a page without `start.ts` does that here.
 */
export function UnifiedApp({
  api,
  services: given
}: {
  readonly api: TheRSSApi
  readonly services?: AppServices
}) {
  const [services] = useState<AppServices>(() => given ?? createServices(api))
  useEffect(
    () => (given || !api.unified ? undefined : followLeaving(api.unified, services.unsaved.answer)),
    [api, given, services]
  )
  // Every page is drawn again with the new words and keeps its state.
  useLanguage()
  return (
    <ServicesContext value={services}>
      <Frame />
    </ServicesContext>
  )
}
