// @vitest-environment jsdom

import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MAX_MARKDOWN_LINES, MAX_TABLE_CELLS } from '../../../shared/readerMarkdown'
import type { ReportNote, ReportPaper, ReportReaderResult } from '../../../shared/reportReader'
import { PaperReadingContent, type PaperReadingContentProps } from './PaperReadingContent'
import type { MarkdownLabels, PaperReadingCopy } from './readingCopy'
import { SafeMarkdownBlocks } from './SafeMarkdownBlocks'

const paper: ReportPaper = {
  arxivId: '2601.00001',
  title: 'Synthetic paper',
  priority: 'direct',
  reason: 'Synthetic reason.',
  score: 9
}
const result: ReportReaderResult = {
  kind: 'daily',
  dates: ['2026-12-20'],
  date: '2026-12-20',
  status: 'completed',
  format: 'json-v1',
  scanned: 1,
  selected: 1,
  papers: [paper],
  body: 'Edition text.',
  detail: ''
}
const note: ReportNote = {
  status: 'available',
  arxivId: paper.arxivId,
  body: '## First\n\n### Detail\n\n## Second',
  level: 'L1'
}
const labels: MarkdownLabels = {
  documentLimit: 'too long',
  documentLimitDetail: (lines) => `over ${lines} lines`,
  tableLiteral: 'as text',
  tableRagged: 'uneven',
  tableTooLarge: (cells) => `over ${cells} cells`
}
const copy: PaperReadingCopy = {
  summary: 'Overview',
  noSummary: 'No overview.',
  noteRegion: 'Note',
  missingNote: (value) => ({ message: `note: ${value?.status ?? 'none'}` }),
  provenance: 'Source',
  provenanceCells: (context) => [{ name: 'Number', value: context.paper.arxivId }],
  markdown: labels
}

const show = (patch: Partial<PaperReadingContentProps> = {}) =>
  render(<PaperReadingContent result={result} paper={paper} note={note} copy={copy} {...patch} />)

describe('the reading content', () => {
  it('shows the overview and the note, and never the text of the edition', () => {
    show()
    expect(screen.getByRole('heading', { name: 'Overview' })).toBeVisible()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByText('Edition text.')).toBeNull()
    expect(screen.getByRole('region', { name: 'Note' })).toHaveTextContent('First')
  })

  it('collapses the provenance and gives anchors to the requested headings', () => {
    const { container } = show({
      summaryId: 'part-0',
      headingId: (index, level) => (level === 2 ? `part-${index + 1}` : undefined)
    })
    const details = container.querySelector('details')!
    expect(details.open).toBe(false)
    expect(within(details).getByText('2601.00001')).toBeInTheDocument()
    expect([...container.querySelectorAll('[id]')].map(({ id }) => id)).toEqual([
      'part-0',
      'part-1',
      'part-3'
    ])
  })

  it('shows the message of a missing note, and the missing overview', () => {
    show({ note: undefined, paper: { ...paper, reason: null } })
    expect(screen.getByText('note: none')).toBeVisible()
    expect(screen.getByText('No overview.')).toBeVisible()
  })
})

describe('a note that is not shown', () => {
  it.each(['missing', 'ambiguous', 'unavailable', 'disabled', 'mismatch'] as const)(
    'shows the message and never the text of a note that is %s',
    (status) => {
      const { container } = show({
        note: { status, arxivId: paper.arxivId, body: 'Hidden text', level: null }
      })
      expect(screen.getByRole('status')).toHaveTextContent(`note: ${status}`)
      expect(screen.queryByRole('region', { name: 'Note' })).toBeNull()
      expect(screen.queryByRole('button')).toBeNull()
      expect(container).not.toHaveTextContent('Hidden text')
    }
  )
})

describe('the forms of Markdown', () => {
  const draw = (content: string) => {
    const { container } = render(<SafeMarkdownBlocks content={content} labels={labels} />)
    return container.querySelector('.reader-markdown')!
  }
  const texts = (root: Element, selector: string) =>
    [...root.querySelectorAll(selector)].map(({ textContent }) => textContent)

  it('draws emphasis, code and a formula inside a line', () => {
    const line = draw('A **bold**, *slanted*, `code` and $M = N$ end.').querySelector('p')!
    expect(line).toHaveTextContent('A bold, slanted, code and M = N end.')
    expect(texts(line, 'strong, em, code, .reader-math-inline')).toEqual([
      'bold',
      'slanted',
      'code',
      'M = N'
    ])
  })

  it('puts the headings one level lower, and ends at the fourth', () => {
    const root = draw('# One\n\n## Two\n\n### Three\n\n#### Four')
    expect([...root.children].map((one) => [one.tagName, one.textContent])).toEqual([
      ['H2', 'One'],
      ['H3', 'Two'],
      ['H4', 'Three'],
      ['H4', 'Four']
    ])
  })

  it('draws a table with its header and its cells', () => {
    const root = draw('| Size | Memory |\n|---|---|\n| **4-bit** | 0.5x |\n| 8-bit | 1x |')
    expect(texts(root, 'thead th')).toEqual(['Size', 'Memory'])
    expect([...root.querySelectorAll('tbody tr')].map((row) => texts(row, 'td'))).toEqual([
      ['4-bit', '0.5x'],
      ['8-bit', '1x']
    ])
    expect(root.querySelector('td strong')).toHaveTextContent('4-bit')
  })

  it('draws lists, tasks, a quotation, a line, code and a formula on its own', () => {
    const root = draw(
      [
        '> A quotation',
        '- plain\n- [x] done\n- [ ] open',
        '1. first\n2. second',
        '---',
        '```python\nprint("**x**")\n```',
        '$$ a = b $$'
      ].join('\n\n')
    )
    expect([...root.children].map(({ tagName }) => tagName)).toEqual([
      ...['BLOCKQUOTE', 'UL', 'OL', 'HR', 'PRE', 'DIV']
    ])
    expect(root.querySelector('blockquote')).toHaveTextContent('A quotation')
    expect(texts(root, 'ul > li')).toEqual(['plain', '☑done', '☐open'])
    expect(texts(root, 'ol > li')).toEqual(['first', 'second'])
    expect(root.querySelector('pre > code')!.textContent).toBe('print("**x**")')
    expect(root.querySelector('.reader-math-equation')).toHaveTextContent('a = b')
  })

  it('shows hostile text and the address of a link, and makes neither of them work', () => {
    const script = '<script>window.hostile = true</script>'
    const root = draw(`Text ${script}\n\n[Original paper](https://evil.example/phish)`)
    expect(root).toHaveTextContent(script)
    expect(root).toHaveTextContent('Original paper (https://evil.example/phish)')
    expect(root.querySelector('script, a, [href], [src]')).toBeNull()
  })
})

describe('Markdown messages', () => {
  it('uses the given text for the display limits and keeps the source text', () => {
    const long = Array.from({ length: MAX_MARKDOWN_LINES + 1 }, () => 'x').join('\n')
    const { rerender } = render(<SafeMarkdownBlocks content={long} labels={labels} />)
    expect(screen.getByText('too long')).toBeVisible()
    expect(screen.getByText(`over ${MAX_MARKDOWN_LINES} lines`)).toBeVisible()
    expect(document.querySelector('.reader-literal-fallback')!.textContent).toBe(long)
    rerender(<SafeMarkdownBlocks content={'| a | b |\n|---|---|\n| one |'} labels={labels} />)
    expect(screen.getByText('uneven')).toBeVisible()
    expect(document.querySelector('.reader-literal-fallback')).toHaveTextContent('| one |')
    const rows = Array.from({ length: MAX_TABLE_CELLS }, () => '| 1 | 2 |').join('\n')
    rerender(<SafeMarkdownBlocks content={`| a | b |\n|---|---|\n${rows}`} labels={labels} />)
    expect(screen.getByText(`over ${MAX_TABLE_CELLS} cells`)).toBeVisible()
  })
})
