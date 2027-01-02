import { app, BrowserWindow, Menu } from 'electron'
import { canBeClose, isAborted } from './mainWindow'

/**
 * The notice of a start from the source, which may not open the data of the user. It uses no
 * database, service, preload script, development address or script, and its session stays in
 * memory. Contract: M5_CONTRACT.md, section 7.
 */
export const CLOSED_NOTICE = [
  '从源码启动的 TheRSS 不打开你的数据。你的数据没有改变。请打开已安装的 TheRSS；开发时运行 npm run trial:unified。',
  'TheRSS does not open your data when it starts from its source. Your data has not changed. Open the installed TheRSS, or run npm run trial:unified for development.'
] as const

const PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>TheRSS</title>
<style>
:root { color-scheme: light dark }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 16px/1.7 system-ui }
p { max-width: 26em; margin: 0; padding: 12px 24px }
</style>
</head>
<body><main><p>${CLOSED_NOTICE[0]}</p><p lang="en">${CLOSED_NOTICE[1]}</p></main></body>
</html>`

export async function showClosedInterface(): Promise<void> {
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'windowMenu' }]))
  const window = new BrowserWindow({
    width: 560,
    height: 320,
    title: 'TheRSS',
    webPreferences: {
      // A partition without `persist:` is kept in memory.
      partition: 'therss-closed',
      javascript: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  const page = window.webContents
  let isClosed = false
  let hasFailed = false
  window.once('closed', () => {
    isClosed = true
    // There is nothing to return to, also on macOS. A failure ends the start itself, with 1.
    if (!hasFailed) app.quit()
  })
  try {
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`)
  } catch (error) {
    // The close also ends the load with an error, which is no failure and can come before the event.
    // Electron gives it -2 or -3. With -2, which is also a real failure, the page is already gone.
    // Nothing in the application ends only the page, so the window then closes, and that quits.
    if (isAborted(error)) await new Promise((done) => setImmediate(done))
    if (isClosed || (canBeClose(error) && page.isDestroyed())) return
    hasFailed = true
    throw error
  }
}
