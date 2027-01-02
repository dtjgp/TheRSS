import type { MainPage } from '../app/navigator'
import { PAGE_NAMES, shellCopy, type PageId } from '../copy/common'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/paths'
import { ProjectNav } from '../projects/ProjectNav'

/** The filled icon marks the current page; a set without a filled variant repeats the outline. */
const ITEMS: readonly {
  readonly id: Exclude<PageId, 'settings'>
  readonly icon: IconName
  readonly current: IconName
}[] = [
  { id: 'today', icon: 'today', current: 'today_fill1' },
  { id: 'weekly', icon: 'date_range', current: 'date_range_fill1' },
  { id: 'discover', icon: 'travel_explore', current: 'travel_explore' },
  { id: 'library', icon: 'collections_bookmark', current: 'collections_bookmark_fill1' },
  { id: 'statistics', icon: 'bar_chart', current: 'bar_chart' }
]

export function Navigation({
  page,
  projectId,
  latestUnread,
  onOpen,
  onOpenProject
}: {
  readonly page: MainPage
  /** The project that was opened last, also while another page is shown. */
  readonly projectId: string | null
  readonly latestUnread: number | null
  readonly onOpen: (page: PageId) => void
  readonly onOpenProject: (projectId: string) => void
}) {
  return (
    <nav className="tr-nav" aria-label={shellCopy.navigation}>
      {ITEMS.map(({ id, icon, current }) => {
        const count = id === 'today' && latestUnread ? latestUnread : null
        return (
          <button
            key={id}
            type="button"
            className="tr-nav-item"
            title={PAGE_NAMES[id]}
            aria-label={count ? shellCopy.todayWithUnread(count) : PAGE_NAMES[id]}
            aria-current={page === id ? 'page' : undefined}
            onClick={() => onOpen(id)}
          >
            <Icon name={page === id ? current : icon} />
            <span>{PAGE_NAMES[id]}</span>
            {count && <span className="tr-nav-count">{shellCopy.unreadCount(count)}</span>}
          </button>
        )
      })}
      <ProjectNav current={page === 'project' ? projectId : null} onOpen={onOpenProject} />
    </nav>
  )
}
