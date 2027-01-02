import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { iconSource } from '../../scripts/export-icon.mjs'

const root = join(import.meta.dirname, '../..')
const read = (path: string) => readFile(join(root, path))
const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex')

describe('P2 the application icon', () => {
  it('is the recorded export of the only source', async () => {
    const record = JSON.parse(String(await read('docs/brand/icon-v7/export.json')))
    const icon = await read('build/icon.png')
    expect(record).toEqual({
      source: { path: 'assets/brand/therss-icon-r.svg', sha256: expect.any(String) },
      icon: { path: 'build/icon.png', sha256: sha256(icon), size: 1024 },
      canvasMargin: 100
    })
    expect(record.source.sha256).toBe(sha256(await read(record.source.path)))
    // The header of a PNG: 1024 × 1024, 8 bits, RGBA.
    expect(icon.subarray(16, 26).toString('hex')).toBe('00000400000004000806')
  })

  it('changes only the canvas around the drawing', async () => {
    const source = String(await read('assets/brand/therss-icon-r.svg'))
    const [, ...drawing] = source.split(/(?<=^<svg[^>]*>)/u)
    const [tag, ...rest] = iconSource(source).split(/(?<=^<svg[^>]*>)/u)
    expect(rest).toEqual(drawing)
    // The body is 88 of 96 units, from 4 to 92, and gets 824 of 1024 pixels.
    const [x, y, width, height] = /viewBox="([^"]+)"/u.exec(tag!)![1]!.split(' ').map(Number)
    const scale = 1024 / width!
    expect([x, height]).toEqual([y, width])
    expect((4 - x!) * scale).toBeCloseTo(100, 6)
    expect(88 * scale).toBeCloseTo(824, 6)
  })

  it('refuses another canvas than the one of the source', () => {
    expect(() => iconSource('<svg viewBox="0 0 24 24"></svg>')).toThrow('viewBox')
  })

  it('is the icon of the README and of both packages', async () => {
    const readme = String(await read('README.md'))
    expect(readme).toContain('src="assets/brand/therss-icon-r.svg"')
    expect(readme).not.toContain('therss-icon-v6')
    expect(JSON.parse(String(await read('package.json'))).build.mac.icon).toBe('build/icon.png')
  })
})
