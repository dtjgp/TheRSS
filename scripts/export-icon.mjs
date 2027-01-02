/**
 * Exports the application icon from its only source: `npm run icon:export`.
 *
 * The pinned Electron draws it, in a window that is never shown, so no dependency is needed. The
 * drawing is not changed. Only the canvas is larger than in the source: the body gets 824 of 1024
 * pixels, which is the size of the icons of macOS.
 */
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { argv, stderr, stdout, versions } from 'node:process'
import { fileURLToPath } from 'node:url'

const ROOT = join(import.meta.dirname, '..')
const SOURCE = 'assets/brand/therss-icon-r.svg'
const ICON = 'build/icon.png'
const RECORD = 'docs/brand/icon-v7/export.json'
const SIZE = 1024
const MARGIN = 100
/** The canvas of the source and the empty border around the body in it. */
const SOURCE_CANVAS = 96
const SOURCE_MARGIN = 4

export function iconSource(source) {
  const canvas = `viewBox="0 0 ${SOURCE_CANVAS} ${SOURCE_CANVAS}"`
  if (!source.includes(canvas)) throw new Error(`The icon source must have ${canvas}`)
  const unit = (SOURCE_CANVAS - 2 * SOURCE_MARGIN) / (SIZE - 2 * MARGIN)
  const start = SOURCE_MARGIN - MARGIN * unit
  const width = SIZE * unit
  return source.replace(
    canvas,
    `viewBox="${start} ${start} ${width} ${width}" width="${SIZE}" height="${SIZE}"`
  )
}

/** Runs in Electron. */
async function draw(app, BrowserWindow, svg, output) {
  app.commandLine.appendSwitch('force-color-profile', 'srgb')
  await app.whenReady()
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  await window.loadURL('data:text/html,<title>icon</title>')
  const picture = await window.webContents.executeJavaScript(`(async () => {
    const image = new Image()
    image.src = ${JSON.stringify(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`)}
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = ${SIZE}
    canvas.getContext('2d').drawImage(image, 0, 0, ${SIZE}, ${SIZE})
    return canvas.toDataURL('image/png')
  })()`)
  writeFileSync(output, Buffer.from(picture.split(',')[1], 'base64'))
  app.exit(0)
}

async function exportIcon() {
  // From here on the Electron of the repository is the copy that nobody sees.
  await import('./quiet-tests.mjs')
  const electron = createRequire(import.meta.url)('electron')
  execFileSync(electron, [fileURLToPath(import.meta.url)], { stdio: 'inherit', timeout: 60_000 })
  const sha256 = (path) =>
    createHash('sha256')
      .update(readFileSync(join(ROOT, path)))
      .digest('hex')
  const record = {
    source: { path: SOURCE, sha256: sha256(SOURCE) },
    icon: { path: ICON, sha256: sha256(ICON), size: SIZE },
    canvasMargin: MARGIN
  }
  mkdirSync(dirname(join(ROOT, RECORD)), { recursive: true })
  writeFileSync(join(ROOT, RECORD), `${JSON.stringify(record, null, 2)}\n`)
  stdout.write(`${ICON}  ${record.icon.sha256}\n`)
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  if (versions.electron) {
    const { app, BrowserWindow } = await import('electron')
    const svg = iconSource(readFileSync(join(ROOT, SOURCE), 'utf8'))
    // Not awaited: Electron is ready only after this file has been loaded.
    draw(app, BrowserWindow, svg, join(ROOT, ICON)).catch((error) => {
      stderr.write(`${error}\n`)
      app.exit(1)
    })
  } else await exportIcon()
}
