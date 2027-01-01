import type { BrowserWindow } from 'electron'

const guarded = new WeakSet<BrowserWindow>()

/**
 * An isolated trial has its own title, and the title of the page must not replace it. Call this
 * before the page loads, so that no title event can arrive before.
 */
export function keepWindowTitle(window: BrowserWindow): void {
  if (guarded.has(window)) return
  guarded.add(window)
  window.on('page-title-updated', (event) => event.preventDefault())
}
