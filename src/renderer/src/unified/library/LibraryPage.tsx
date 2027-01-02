import { useRef, useState } from 'react'
import { Tabs } from '../components/Tabs'
import { emptyCopy, TAB_NAMES, workListCopy, type LibraryTab } from '../copy/library'
import { WorkList } from './WorkList'
import { TAB_PANEL } from './workRows'

const TABS = Object.keys(TAB_NAMES) as LibraryTab[]

/** The library: what the user wants to read, has saved, has analyzed and has dismissed. */
export function LibraryPage() {
  const titleRef = useRef<HTMLHeadingElement>(null)
  const [tab, setTab] = useState<LibraryTab>('queued')
  return (
    <WorkList
      view={tab}
      label={workListCopy.list}
      titleRef={titleRef}
      header={
        <div className="tr-page-header tr-library-header">
          <div className="tr-page-title">
            <h1 ref={titleRef} tabIndex={-1}>
              {workListCopy.title}
            </h1>
          </div>
          <Tabs
            label={workListCopy.tabs}
            tabs={TABS.map((id) => ({ id, name: TAB_NAMES[id] }))}
            active={tab}
            panelId={TAB_PANEL}
            onChange={setTab}
          />
        </div>
      }
      empty={emptyCopy[tab]}
    />
  )
}
