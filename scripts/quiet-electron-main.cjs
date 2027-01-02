/**
 * Runs first in the main process of the Electron copy for tests (see `quiet-tests.mjs`). The copy is
 * a background-only application for macOS: it is not in the Dock or in ⌘Tab and it cannot become
 * active. Here its windows become invisible and transparent for the mouse, and what the application
 * learns about its own focus is what it would learn if its newest window were in front.
 *
 * The windows are real: size, layout, pictures, input of the tests and timers are not changed.
 */
/* eslint-disable @typescript-eslint/no-require-imports, no-undef -- CommonJS runs before Electron's own start script. */
// First of all: Electron shows an uncaught error in a window. Here it ends the application, and the
// test fails with the same text.
process.on('uncaughtException', (error) => {
  process.stderr.write(`Uncaught error in the main process: ${error?.stack ?? error}\n`)
  process.exit(1)
})

const electron = require('electron')
const { app, Menu, dialog, powerSaveBlocker, shell, webContents } = electron

/** Nearly nothing. With 0 macOS says that the window is not visible, and it is not drawn. */
const OPACITY = 0.001

/** The window that would have the focus, or null. */
let front = null
const isOpen = (window) => Boolean(window) && !window.isDestroyed()

function bringToFront(window) {
  if (!isOpen(window) || front === window || !window.isVisible()) return
  const previous = front
  front = window
  // Like the messages of macOS: after the call that caused them, the old window first.
  setImmediate(() => {
    if (isOpen(previous)) {
      previous.emit('blur')
      app.emit('browser-window-blur', {}, previous)
    }
    if (isOpen(window) && front === window) {
      window.emit('focus')
      app.emit('browser-window-focus', {}, window)
    }
  })
}
function leaveFront(window) {
  if (front !== window) return
  front = null
  if (isOpen(window))
    setImmediate(() => {
      window.emit('blur')
      app.emit('browser-window-blur', {}, window)
    })
  bringToFront(BrowserWindow.getAllWindows().find((other) => other !== window && isOpen(other)))
}

const { BrowserWindow } = electron
const { prototype } = BrowserWindow
const { showInactive, hide, minimize } = prototype
Object.assign(prototype, {
  show() {
    showInactive.call(this)
    bringToFront(this)
  },
  focus() {
    bringToFront(this)
  },
  blur() {
    leaveFront(this)
  },
  hide() {
    hide.call(this)
    leaveFront(this)
  },
  minimize() {
    minimize.call(this)
    leaveFront(this)
  },
  isFocused() {
    return front === this
  },
  moveTop() {},
  flashFrame() {},
  // The next two would switch to another space or cover the desktop.
  setFullScreen() {
    throw new Error('Quiet tests cannot use full screen')
  },
  setKiosk() {
    throw new Error('Quiet tests cannot use the kiosk mode')
  }
})

// Inside the constructor, and before a window that is shown at once is on the screen.
app.on('browser-window-created', (_event, window) => {
  window.setOpacity(OPACITY)
  window.setIgnoreMouseEvents(true)
  window.setHiddenInMissionControl?.(true)
  window.on('show', () => bringToFront(window))
  window.once('closed', () => leaveFront(window))
})

app.on('web-contents-created', (_event, contents) => {
  contents.setBackgroundThrottling(false)
  contents.setAudioMuted(true)
  // Inside its window the page gets the focus as always, for example from a native button. The
  // system does not let a background application come to the front with it.
  const { focus } = contents
  contents.focus = () => {
    focus.call(contents)
    bringToFront(BrowserWindow.fromWebContents(contents))
  }
  contents.isFocused = () => isOpen(front) && front.webContents === contents
})
webContents.getFocusedWebContents = () => (isOpen(front) ? front.webContents : null)

app.focus = () => {
  if (!front) bringToFront(BrowserWindow.getAllWindows().find(isOpen))
}
app.show = () => undefined
app.setActivationPolicy = () => undefined
if (app.dock) {
  app.dock.show = () => Promise.resolve()
  app.dock.bounce = () => -1
  app.dock.setBadge = () => undefined
}
// A suspended application would run its timers late.
app.once('ready', () => powerSaveBlocker.start('prevent-app-suspension'))

const { sendActionToFirstResponder } = Menu
Menu.sendActionToFirstResponder = (action) => {
  // macOS sends this one to the key window, and an application in the background has none.
  if (action === 'performClose:') front?.close()
  else sendActionToFirstResponder.call(Menu, action)
}

/** What would appear on the screen or make a sound. A test that needs one replaces it. */
const refuse = (name) => () => {
  throw new Error(`Quiet tests do not open: ${name}`)
}
for (const name of Object.keys(dialog).filter((name) => /^show/u.test(name)))
  dialog[name] = refuse(`dialog.${name}`)
Menu.prototype.popup = refuse('Menu.popup')
electron.ShareMenu.prototype.popup = refuse('ShareMenu.popup')
electron.Notification.prototype.show = () => undefined
shell.beep = () => undefined
for (const name of ['openExternal', 'openPath']) shell[name] = async () => refuse(`shell.${name}`)()
shell.showItemInFolder = refuse('shell.showItemInFolder')
