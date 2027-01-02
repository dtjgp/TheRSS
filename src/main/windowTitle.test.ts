import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import { keepWindowTitle } from './windowTitle'

it('keeps the title of the window instead of the one of the page, with one listener', () => {
  const events = new EventEmitter()
  const window = events as unknown as BrowserWindow
  keepWindowTitle(window)
  keepWindowTitle(window)
  expect(events.listenerCount('page-title-updated')).toBe(1)
  const preventDefault = vi.fn()
  events.emit('page-title-updated', { preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
})
