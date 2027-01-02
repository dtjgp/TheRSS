import { useId } from 'react'
import { useAppServices, useObservable } from '../app/services'
import { Button } from '../components/controls'
import { Tabs } from '../components/Tabs'
import { settingsCopy } from '../copy/settings'
import { PAGE_NAMES } from '../copy/common'
import { openHelp } from '../help/openHelp'
import { SETTINGS_TABS } from './tabs'

/** The frame of all settings. Every tab has a page and a file of texts of its own. */
export function SettingsPage() {
  const { shell } = useAppServices()
  const { settingsTab } = useObservable(shell)
  const panelId = useId()
  const { Component } = SETTINGS_TABS.find(({ id }) => id === settingsTab)!
  return (
    <main className="tr-main">
      <section className="tr-pane" aria-label={PAGE_NAMES.settings}>
        <div className="tr-page-header tr-settings-header">
          <div className="tr-page-title">
            <h1>{PAGE_NAMES.settings}</h1>
          </div>
          <Tabs
            label={settingsCopy.tabs}
            tabs={SETTINGS_TABS}
            active={settingsTab}
            panelId={panelId}
            onChange={shell.openSettings}
          />
        </div>
        {/* Another tab starts at its top. */}
        <div className="tr-scroll tr-settings" key={settingsTab}>
          <div
            className="tr-settings-content"
            role="tabpanel"
            id={panelId}
            aria-labelledby={`${panelId}-${settingsTab}`}
          >
            <Component />
          </div>
          <div className="tr-settings-content tr-settings-end">
            <Button onClick={() => openHelp(shell)}>{settingsCopy.help}</Button>
          </div>
        </div>
      </section>
    </main>
  )
}
