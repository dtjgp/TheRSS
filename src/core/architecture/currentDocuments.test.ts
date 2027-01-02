import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OLD_NAMES_IN_DOCUMENTS, repositoryFiles } from '../../../scripts/old-interfaces.mjs'
import {
  anchorsOf,
  CURRENT_DOCUMENTS,
  findInDocuments,
  VIEWED_IMAGES,
  type DocumentRepository,
  type ViewedImages
} from './currentDocuments'

const ROOT = join(import.meta.dirname, '../../..')
const PICTURE = 'docs/images/page.png'
const ICON = 'assets/brand/therss-icon-r.svg'
const sha256 = (content: string) => createHash('sha256').update(content).digest('hex')

/** A small repository without a finding. Each test below changes one thing in it. */
const FILES: Record<string, string> = {
  'README.md': [
    '# Start',
    'Read [the guide](docs/GUIDE.md#退回-060 "Guide"), [this](#start) and [the folder](docs/).',
    'See <https://example.com/missing.md>, [the web](https://example.com/#none) and [a][guide].',
    '![The page](docs/images/page.png) <img src="docs/images/page.png" alt="" />',
    'Run `npm run check` or `npm run --silent build:all`. 运行 npm run check。',
    '```bash\nnpm run check\n# [no link](nowhere.md)\n```',
    '[guide]: docs/GUIDE.md#twice-1'
  ].join('\n\n'),
  'docs/GUIDE.md': '# Guide\n\n### 退回 0.6.0\n\n## Twice\n\n## Twice\n\n[back](../README.md)',
  [PICTURE]: 'pixels'
}

function findings(change: Record<string, string | null> = {}, images = viewed()): string[] {
  const files = Object.fromEntries(
    Object.entries({ ...FILES, ...change }).filter(([, content]) => content !== null)
  ) as Record<string, string>
  const repository: DocumentRepository = {
    files: Object.keys(files),
    read: (file) => Buffer.from(files[file]!),
    commands: ['check', 'build:all']
  }
  return findInDocuments(repository, {
    documents: ['README.md', 'docs/GUIDE.md'],
    images,
    forbidden: [...OLD_NAMES_IN_DOCUMENTS, '/Users/']
  })
}
const viewed = (sha = sha256('pixels'), viewedOn = '2027-01-01'): ViewedImages => ({
  [PICTURE]: { sha256: sha, viewedOn }
})
const readme = (text: string) => ({ 'README.md': `${FILES['README.md']}\n\n${text}` })

describe('the current documents of this repository', () => {
  it('have correct links, commands, names and images', () => {
    const files = repositoryFiles(ROOT)
    const skill = files.filter((file) => file.startsWith('skills/therss-ui-improvement/'))
    expect(CURRENT_DOCUMENTS.filter((file) => file.startsWith('skills/')).sort()).toEqual(
      skill.sort()
    )
    const { scripts } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>
    }
    const repository: DocumentRepository = {
      files,
      read: (file) => readFileSync(join(ROOT, file)),
      commands: Object.keys(scripts)
    }
    expect(
      findInDocuments(repository, {
        documents: CURRENT_DOCUMENTS,
        images: VIEWED_IMAGES,
        forbidden: [...OLD_NAMES_IN_DOCUMENTS, '/Users/']
      })
    ).toEqual([])
  })
})

describe('each rule for the current documents finds its example', () => {
  it('finds nothing in a correct repository', () => {
    expect(findings()).toEqual([])
  })

  it('a document that is missing', () => {
    expect(findings({ 'docs/GUIDE.md': null })).toContain('docs/GUIDE.md: is missing')
  })

  it.each([
    ['[a](docs/NONE.md)', 'docs/NONE.md'],
    ['[a](docs/guide.md)', 'docs/guide.md'],
    ['[a](../outside.md)', '../outside.md'],
    ['[a](/docs/GUIDE.md)', '/docs/GUIDE.md'],
    ['![a](docs/images/none.png)', 'docs/images/none.png'],
    ['<img alt="" src="none.svg" />', 'none.svg'],
    ['[a]: none.md', 'none.md'],
    ["<img alt='' src='none.png' />", 'none.png'],
    ["<a href='none.md'>a</a>", 'none.md']
  ])('a link to no file: %s', (text, target) => {
    expect(findings(readme(text))).toEqual([`README.md: the link ${target} has no file`])
  })

  it.each([
    ['[a](#nowhere)', '#nowhere'],
    ['[a](docs/GUIDE.md#退回-061)', 'docs/GUIDE.md#退回-061'],
    ['[a](docs/GUIDE.md#twice-2)', 'docs/GUIDE.md#twice-2']
  ])('a link to no heading: %s', (text, target) => {
    expect(findings(readme(text))).toEqual([`README.md: the link ${target} has no heading`])
  })

  it.each(['`npm run check:old`', '```bash\nnpm run -s check:old\n```', 'npm run check:old.'])(
    'a command that does not exist: %s',
    (text) => {
      expect(findings(readme(text))).toEqual(['README.md: npm run check:old does not exist'])
    }
  )

  it.each([...OLD_NAMES_IN_DOCUMENTS, '/Users/'])('the name %s', (name) => {
    expect(findings(readme(`\`\`\`text\n${name}x\n\`\`\``))).toContain(
      `README.md: has the name ${name}`
    )
  })

  it('an image that changed, that nobody viewed, that is gone, or without a date', () => {
    expect(findings({ [PICTURE]: 'other' })).toEqual([`${PICTURE}: changed after it was viewed`])
    expect(findings({}, {})).toEqual([`${PICTURE}: was not viewed`])
    expect(findings({}, { ...viewed(), 'docs/images/old.png': viewed()[PICTURE]! })).toEqual([
      'docs/images/old.png: was viewed, but does not exist'
    ])
    for (const date of ['', '2027-1-1', '2027-02-30'])
      expect(findings({}, viewed(undefined, date))).toEqual([
        `${PICTURE}: has no date when it was viewed`
      ])
  })
})

describe('a picture that a document shows from another folder', () => {
  const pictures = {
    'docs/other.png': 'pixels',
    'docs/other.JPG': 'pixels',
    [ICON]: 'icon',
    ...readme(`![a](docs/other.png) <img src='docs/other.JPG' /> ![b](${ICON})`)
  }

  it('needs a record too, but the icon of the application does not', () => {
    expect(findings(pictures)).toEqual([
      'docs/other.png: was not viewed',
      'docs/other.JPG: was not viewed'
    ])
  })

  it.each(['assets/brand/screen.png', 'docs/brand/screen.png', 'assets/brand/other-icon.svg'])(
    'needs a record beside the icon: %s',
    (file) => {
      const shown = { [file]: 'pixels', ...readme(`![a](${file})`) }
      expect(findings(shown)).toEqual([`${file}: was not viewed`])
      const images = { ...viewed(), [file]: viewed()[PICTURE]! }
      expect(findings(shown, images)).toEqual([])
      expect(findings({ ...shown, [file]: 'new' }, images)).toEqual([
        `${file}: changed after it was viewed`
      ])
    }
  )

  it('passes with its record, and fails after a change', () => {
    const record = viewed()[PICTURE]!
    const images = { ...viewed(), 'docs/other.png': record, 'docs/other.JPG': record }
    expect(findings(pictures, images)).toEqual([])
    expect(findings({ ...pictures, 'docs/other.png': 'new' }, images)).toEqual([
      'docs/other.png: changed after it was viewed'
    ])
  })
})

describe('the anchors of headings', () => {
  it('are those of GitHub', () => {
    const text = [
      '# `npm run x`: [A link](b.md) & *more*',
      '```md\n# not a heading\n```',
      '## CI 和依赖 ##',
      '## 旧存储代码的读写（SW5b）',
      '#no heading'
    ].join('\n')
    expect(anchorsOf(text)).toEqual(['npm-run-x-a-link--more', 'ci-和依赖', '旧存储代码的读写sw5b'])
  })
})
