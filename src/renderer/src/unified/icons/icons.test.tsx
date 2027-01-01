// @vitest-environment jsdom

import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Icon } from './Icon'
import manifest from './manifest.json'
import { ICON_PATHS, type IconName } from './paths'

const directory = join(process.cwd(), 'src/renderer/src/unified/icons')
const key = (icon: (typeof manifest.icons)[number]) =>
  icon.variant === 'fill' ? `${icon.name}_fill1` : icon.name

describe('icon provenance', () => {
  it('lists every source file and component path exactly once', () => {
    const listed = manifest.icons.map(key).sort()
    expect(readdirSync(join(directory, 'source')).sort()).toEqual(
      manifest.icons.map((icon) => icon.source.replace('source/', '')).sort()
    )
    expect(Object.keys(ICON_PATHS).sort()).toEqual(listed)
    expect(new Set(listed).size).toBe(listed.length)
  })

  it.each(manifest.icons.map((icon) => [key(icon), icon] as const))(
    'draws the unchanged upstream path of %s',
    (name, icon) => {
      const source = readFileSync(join(directory, icon.source))
      expect(createHash('sha256').update(source).digest('hex')).toBe(icon.sha256)
      expect(icon.commit).toBe('10ecc14790612ca8fd164e3f4ffe9c16fc50d5b7')
      expect(icon.upstreamPath).toBe(
        `symbols/web/${icon.name}/materialsymbolsoutlined/${name}_24px.svg`
      )
      expect(icon.modified).toBe(true)
      const { container } = render(<Icon name={name as IconName} />)
      const svg = container.querySelector('svg')!
      expect(svg).toHaveAttribute('aria-hidden', 'true')
      expect(svg).toHaveAttribute('fill', 'currentColor')
      expect(source.toString()).toContain(
        `<path d="${svg.querySelector('path')!.getAttribute('d')}"`
      )
    }
  )
})
