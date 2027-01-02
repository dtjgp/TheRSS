import type { ReactNode } from 'react'
import { useAppServices, useObservable } from '../app/services'
import { helpCopy } from '../copy/help'

function Part({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  )
}

function Terms({
  entries,
  kind
}: {
  readonly entries: readonly (readonly [string, string])[]
  readonly kind: 'keys' | 'names' | 'tools'
}) {
  return (
    <dl data-kind={kind}>
      {entries.map(([term, text], index) => (
        <div key={index}>
          <dt>{term}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  )
}

const List = ({ texts }: { readonly texts: readonly string[] }) => (
  <ul>
    {texts.map((text, index) => (
      <li key={index}>{text}</li>
    ))}
  </ul>
)

/** The content of the help below its title. */
export function HelpDialog() {
  const { preferences } = useAppServices()
  const { environment } = useObservable(preferences)
  return (
    // It takes the focus, because without that no key could scroll to its end.
    <div className="tr-help" role="group" aria-label={helpCopy.title} tabIndex={0}>
      <Part title={helpCopy.shortcuts}>
        <Terms kind="keys" entries={helpCopy.keys} />
        <p>{helpCopy.shortcutsNote}</p>
      </Part>
      <Part title={helpCopy.pages}>
        <Terms kind="names" entries={helpCopy.pageTexts} />
        <p>{helpCopy.systemLanguage}</p>
      </Part>
      <Part title={helpCopy.analysis}>
        <List texts={helpCopy.analysisTexts} />
      </Part>
      <Part title={helpCopy.data}>
        <p>{environment ? helpCopy.dataPlaces[environment.mode] : helpCopy.dataUnknown}</p>
        <List texts={helpCopy.dataTexts} />
      </Part>
      <Part title={helpCopy.network}>
        <List texts={helpCopy.networkTexts} />
        <p>{helpCopy.networkNote}</p>
      </Part>
      <Part title={helpCopy.mcp}>
        <p>{helpCopy.mcpText}</p>
        <ol>
          {helpCopy.mcpSteps.map(({ text, code }, index) => (
            <li key={index}>
              {text}
              <code>{code}</code>
            </li>
          ))}
        </ol>
        <p>{helpCopy.mcpToolsText}</p>
        <Terms kind="tools" entries={helpCopy.mcpTools} />
      </Part>
    </div>
  )
}
