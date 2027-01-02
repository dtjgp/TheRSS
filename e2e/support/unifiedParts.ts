import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { build } from 'vite'
import type { AppServices } from '../../src/renderer/src/unified/app/services'

/**
 * Runs the real page with small pages and menu entries in place of those of the later steps, and
 * with its services in reach of a test. The preload interface, the main process, the database, the
 * styles and the policy of the page are the built ones. Later steps replace the placeholders, and
 * these tests of the frame do not notice.
 */

/**
 * The preload interface in the page: it counts the calls and can hold back or refuse one name. The
 * calls of the library have names like `library.change`.
 */
export interface HeldApi {
  readonly calls: readonly { readonly name: string; readonly args: readonly unknown[] }[]
  /** The next request goes out, but its reply waits for `release`. Later ones are not held. */
  hold(name: string): void
  /** True when the reply of the held request has arrived. */
  arrived(name: string): boolean
  release(name: string): void
  /** Refuses the next requests without sending them. `hold` keeps the refusal back, too. */
  refuse(name: string, times?: number): void
  /** Sends the next request, but its reply is lost. */
  lose(name: string): void
}

declare global {
  interface Window {
    unifiedServices?: AppServices
    heldApi?: HeldApi
  }
}

const UNIFIED = resolve('src/renderer/src/unified')
type Parts = Readonly<Record<string, string>>
const COMMANDS = `${UNIFIED}/commands/useAppCommands`
const REPLACED: Parts = {
  [`${UNIFIED}/weekly/WeeklyPage`]: `export { SmallWeeklyPage as WeeklyPage } from '${UNIFIED}/weekly.testSupport'`,
  [`${UNIFIED}/discover/DiscoverPage`]: `
    import { createElement as h, useEffect, useState } from 'react'
    import { useServices } from '${UNIFIED}/app/services'
    import { ItemPane } from '${UNIFIED}/paper/ItemPane'
    export function DiscoverPage() {
      const { api } = useServices()
      const [latest, setLatest] = useState(null)
      useEffect(() => void api.getLatestDiscover().then(setLatest), [api])
      const item = latest?.items.find(({ kind }) => kind === 'paper')
      return h('main', { className: 'tr-main' }, h('h1', { tabIndex: -1 }, 'Results'),
        item && h(ItemPane, { item, sessionId: latest.id, onClose() {} }))
    }`,
  [`${UNIFIED}/search/RecordPage`]: `
    import { createElement as h } from 'react'
    import { useServices } from '${UNIFIED}/app/services'
    import { useEscape } from '${UNIFIED}/app/surface'
    export function RecordPage() {
      useEscape(useServices().navigate.goBack)
      return h('main', { className: 'tr-main' }, h('h1', { tabIndex: -1 }, 'Record'))
    }`,
  [`${UNIFIED}/search/SearchBox`]: `
    import { createElement as h } from 'react'
    export const SearchBox = () => h('input', { 'aria-label': 'Search' })`,
  // One entry that needs the open paper, and one that is still looked up.
  [`${UNIFIED}/paper/reading/useReadingEntries`]: `
    export const useReadingEntries = ({ detail }) => [{
      id: 'text', label: 'Plain text', onSelect() {},
      ...(detail ? {} : { disabled: true, hint: 'Open the paper first' })
    }]`,
  [`${UNIFIED}/wiki/useWikiEntries`]: `
    export const useWikiEntries = () =>
      [{ id: 'wiki', label: 'Promote', disabled: true, hint: 'Searching', onSelect() {} }]`,
  // The step M2-4 owns the commands. Here the menu command does what the message button does.
  [COMMANDS]: `
    import { useEffect } from 'react'
    export function useAppCommands(services) {
      useEffect(() => {
        window.unifiedServices = services
        return services.api.onAppCommand((command) => {
          if (command === 'undo') void services.undo.run()
        })
      }, [services])
    }`
}
const ENTRY = `
  import { createRoot } from 'react-dom/client'
  import { UnifiedApp } from '${UNIFIED}/UnifiedApp'
  const calls = [], held = new Map(), refused = new Map(), lost = new Set(), wrapped = new Map()
  const wrap = (name, real) => (...args) => {
    calls.push({ name, args })
    const refusals = refused.get(name) ?? 0
    if (refusals > 0) refused.set(name, refusals - 1)
    const reply = refusals > 0
      ? Promise.reject(new Error('Refused by the test'))
      : lost.delete(name)
        ? real(...args).then(() => Promise.reject(new Error('Lost by the test')))
        : real(...args)
    const gate = held.get(name)
    if (!gate || gate.used) return reply
    gate.used = true
    return Promise.resolve(reply).finally(() => {
      gate.arrived = true
      return gate.promise
    })
  }
  const proxy = (target, prefix) => new Proxy({}, {
    get: (_target, key) => {
      const real = target[key]
      const name = prefix + String(key)
      if (!wrapped.has(name) && key === 'library' && real) wrapped.set(name, proxy(real, 'library.'))
      else if (!wrapped.has(name) && typeof real !== 'function') return real
      else if (!wrapped.has(name)) wrapped.set(name, wrap(name, real))
      return wrapped.get(name)
    }
  })
  const api = proxy(window.therss, '')
  window.heldApi = {
    calls,
    hold: (name) => held.set(name, Promise.withResolvers()),
    arrived: (name) => held.get(name)?.arrived === true,
    release: (name) => { held.get(name)?.resolve(); held.delete(name) },
    refuse: (name, times = 1) => refused.set(name, times),
    lose: (name) => lost.add(name)
  }
  createRoot(document.getElementById('root')).render(<UnifiedApp api={api} />)`
const ENTRY_ID = `${UNIFIED}/test-page.tsx`
const MARK = '\0replaced:'

const bundle = (replaced: Parts): Promise<string> =>
  build({
    configFile: false,
    logLevel: 'error',
    plugins: [
      {
        name: 'replace-placeholders',
        enforce: 'pre',
        async resolveId(source, importer) {
          if (source === ENTRY_ID) return source
          if (!importer || !source.startsWith('.')) return null
          const path = resolve(importer, '..', source)
          return path in replaced ? `${MARK}${path}` : null
        },
        load: (id) =>
          id === ENTRY_ID ? ENTRY : id.startsWith(MARK) ? replaced[id.slice(MARK.length)] : null
      }
    ],
    build: {
      write: false,
      minify: false,
      cssCodeSplit: false,
      rollupOptions: {
        input: ENTRY_ID,
        output: { format: 'es', inlineDynamicImports: true }
      }
    }
  } as Parameters<typeof build>[0]).then((result) => {
    const outputs = [result].flat().flatMap((one) => ('output' in one ? one.output : []))
    const chunk = outputs.find((one) => one.type === 'chunk')
    if (chunk?.type !== 'chunk') throw new Error('The test page was not built')
    return chunk.code
  })
let parts: Promise<string> | undefined
let services: Promise<string> | undefined

/** Loads the page again with the parts above. Call it before the first action. */
export const withParts = async (page: Page): Promise<void> =>
  reloadWith(page, await (parts ??= bundle(REPLACED)))

/** The real pages, only with their services in reach. The menu command has only “undo”. */
export const withServices = async (page: Page): Promise<void> =>
  reloadWith(page, await (services ??= bundle({ [COMMANDS]: REPLACED[COMMANDS]! })))

async function reloadWith(page: Page, body: string): Promise<void> {
  await page.route(/\/assets\/unified-[^/]+\.js$/u, (route) =>
    route.fulfill({ contentType: 'text/javascript', body })
  )
  await page.reload()
  await page.waitForFunction(() => window.unifiedServices !== undefined)
}
