import logo from '../../../../../assets/brand/therss-icon-r.svg'
import { IconButton } from '../components/controls'
import { PAGE_NAMES, shellCopy } from '../copy/common'
import { SearchBox } from '../search/SearchBox'

export function TopBar({
  navigationExpanded,
  settingsOpen,
  onToggleNavigation,
  onOpenSettings
}: {
  readonly navigationExpanded: boolean
  readonly settingsOpen: boolean
  readonly onToggleNavigation: () => void
  readonly onOpenSettings: () => void
}) {
  return (
    <header className="tr-top">
      <div className="tr-brand">
        <span className="tr-menu-toggle">
          <IconButton
            icon="menu"
            label={shellCopy.toggleNavigation}
            expanded={navigationExpanded}
            onClick={onToggleNavigation}
          />
        </span>
        <img src={logo} alt="" />
        <b>{shellCopy.brand}</b>
      </div>
      <SearchBox />
      <IconButton
        icon="settings"
        label={PAGE_NAMES.settings}
        pressed={settingsOpen}
        onClick={onOpenSettings}
      />
    </header>
  )
}
