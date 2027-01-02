import { render } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { vi } from 'vitest'
import type { TheRSSApi } from '../../../shared/api'
import type { AppCommand } from '../../../shared/ipc'
import { fakeApi } from './app/services.testSupport'
import { FakeReader } from './today/fakeReader.testSupport'
import { UnifiedApp } from './UnifiedApp'

/** The whole page on the synthetic reader; any interface without an answer throws. */
export function renderApp(reader = new FakeReader(), answers: Partial<TheRSSApi> = {}) {
  const listeners = new Set<(command: AppCommand) => void>()
  const api = fakeApi(reader, {
    ...answers,
    onAppCommand: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  })
  // jsdom has no layout; the end-to-end tests check real scrolling.
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  const view = render(<UnifiedApp api={api} />)
  return {
    ...view,
    reader,
    user: userEvent.setup(),
    listeners,
    command: (command: AppCommand) => listeners.forEach((listener) => listener(command))
  }
}
