import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { start } from './start'
import { UnifiedApp } from './UnifiedApp'
import './styles/tokens.css'
import './styles/base.css'
import './styles/controls.css'
import './styles/shell.css'
import './styles/list.css'
import './styles/reader.css'
import './styles/formula.css'
import './styles/weekly.css'
import './styles/detail.css'
import './styles/discover.css'
import './styles/search.css'
import './styles/library.css'
import './styles/projects.css'
import './styles/wiki.css'
import './styles/settings.css'
import './styles/statistics.css'
import './styles/help.css'

const root = createRoot(document.getElementById('root')!)
void start(window.therss, (services) =>
  root.render(
    <StrictMode>
      <UnifiedApp api={window.therss} services={services} />
    </StrictMode>
  )
)
