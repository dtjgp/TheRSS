import type { ReactNode } from 'react'
import {
  MAX_TABLE_CELLS,
  parseInlineMarkdownTokens,
  parseReaderMarkdownBlocks,
  type InlineToken
} from '../../../shared/readerMarkdown'
import type { MarkdownLabels } from './readingCopy'

/** Returns the anchor of a heading from its block position and its level in the source. */
export type HeadingId = (index: number, level: number) => string | undefined

/**
 * Draws one formula as elements, or returns null when it must stay text. The text is untrusted.
 * `place` is different for every formula of a page and stays the same between renders. A formula
 * that is not typeset is always shown as `source`: exactly as it is written, with its signs.
 */
export type RenderFormula = (
  tex: string,
  display: boolean,
  place: string,
  source: string
) => ReactNode

/** Render parsed inline tokens declaratively as React nodes (never dangerouslySetInnerHTML). */
function renderInlineTokens(
  tokens: readonly InlineToken[],
  keyPrefix: string,
  drawFormula: RenderFormula | undefined
): ReactNode[] {
  // Formulas are the only reason to look inside emphasis; without them that text stays as it is.
  const emphasized = (value: string, key: string): ReactNode =>
    drawFormula
      ? renderInlineTokens(parseInlineMarkdownTokens(value, false, 'tex'), key, drawFormula)
      : value
  return tokens.map((token, idx) => {
    const k = `${keyPrefix}-${idx}`
    switch (token.kind) {
      case 'text':
        return token.value
      case 'code':
        return <code key={k}>{token.value}</code>
      case 'math':
        if (drawFormula && token.source !== undefined)
          return drawFormula(token.value, token.display === true, k, token.source) ?? token.source
        return (
          <span key={k} className="reader-math-inline">
            {token.value}
          </span>
        )
      case 'bold':
        return <strong key={k}>{emphasized(token.value, k)}</strong>
      case 'italic':
        return <em key={k}>{emphasized(token.value, k)}</em>
      case 'link':
        // Source Markdown URLs are untrusted and must never emit navigable <a href> elements.
        return (
          <span key={k} className="reader-safe-link" title={token.url}>
            {renderInlineTokens(token.label, `${k}-l`, drawFormula)} ({token.url})
          </span>
        )
    }
  })
}

/** Declarative Markdown renderer preserving headings, tables, formulas, lists, and hostile text literally. */
export function SafeMarkdownBlocks({
  content,
  labels,
  headingId,
  renderFormula,
  place = ''
}: {
  readonly content: string
  readonly labels: MarkdownLabels
  readonly headingId?: HeadingId
  /** Turns on typeset formulas and the rules that recognize them. */
  readonly renderFormula?: RenderFormula | undefined
  /** Tells this text from other texts that use the same `renderFormula`. */
  readonly place?: string
}) {
  const syntax = renderFormula ? 'tex' : 'basic'
  const drawFormula: RenderFormula | undefined =
    renderFormula &&
    ((tex, display, key, source) => renderFormula(tex, display, place + key, source))
  const renderInlineNodes = (source: string, keyPrefix: string) =>
    renderInlineTokens(parseInlineMarkdownTokens(source, true, syntax), keyPrefix, drawFormula)
  const parsed = parseReaderMarkdownBlocks(content, syntax)
  if (parsed.kind === 'truncated-document') {
    return (
      <div className="reader-markdown">
        <div className="reader-notice-box" role="note">
          <strong>{labels.documentLimit}</strong>
          <p>{labels.documentLimitDetail(parsed.maxLines)}</p>
        </div>
        <pre className="reader-literal-fallback">{parsed.text}</pre>
      </div>
    )
  }

  return (
    <div className="reader-markdown">
      {parsed.blocks.map((block, index) => {
        const key = `b-${index}`
        switch (block.kind) {
          case 'code':
            return (
              <pre key={key} className="reader-code-block">
                <code>{block.code}</code>
              </pre>
            )
          case 'math':
            return (
              (block.source !== undefined &&
                drawFormula?.(block.expr, true, key, block.source)) || (
                <div key={key} className="reader-math-equation">
                  <span>{block.source ?? block.expr}</span>
                </div>
              )
            )
          case 'heading': {
            const contentNodes = renderInlineNodes(block.text, key)
            const id = headingId?.(index, block.level)
            if (block.level === 1)
              return (
                <h2 key={key} id={id} className="reader-md-h2">
                  {contentNodes}
                </h2>
              )
            if (block.level === 2)
              return (
                <h3 key={key} id={id} className="reader-md-h3">
                  {contentNodes}
                </h3>
              )
            return (
              <h4 key={key} id={id} className="reader-md-h4">
                {contentNodes}
              </h4>
            )
          }
          case 'hr':
            return <hr key={key} className="reader-md-hr" />
          case 'table':
            return (
              <div key={key} className="reader-table-scroll">
                <table className="reader-data-table">
                  <thead>
                    <tr>
                      {block.headers.map((cell, ci) => (
                        <th key={`${key}-h-${ci}`}>{renderInlineNodes(cell, `${key}-h-${ci}`)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((cells, ri) => (
                      <tr key={`${key}-r-${ri}`}>
                        {cells.map((cell, ci) => (
                          <td key={`${key}-c-${ri}-${ci}`}>
                            {renderInlineNodes(cell, `${key}-c-${ri}-${ci}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          case 'table-fallback':
            return (
              <div key={key}>
                <div className="reader-notice-box" role="note">
                  <strong>{labels.tableLiteral}</strong>
                  <p>{block.ragged ? labels.tableRagged : labels.tableTooLarge(MAX_TABLE_CELLS)}</p>
                </div>
                <pre className="reader-literal-fallback">{block.literal}</pre>
              </div>
            )
          case 'blockquote':
            return (
              <blockquote key={key} className="reader-md-quote">
                {renderInlineNodes(block.text, key)}
              </blockquote>
            )
          case 'ul':
            return (
              <ul key={key} className="reader-md-list">
                {block.items.map((item, li) => {
                  const itemKey = `${key}-li-${li}`
                  return item.checked !== undefined ? (
                    <li key={itemKey} className="reader-task-item">
                      <span aria-hidden="true">{item.checked ? '☑' : '☐'}</span>
                      <span>{renderInlineNodes(item.text, itemKey)}</span>
                    </li>
                  ) : (
                    <li key={itemKey}>{renderInlineNodes(item.text, itemKey)}</li>
                  )
                })}
              </ul>
            )
          case 'ol':
            return (
              <ol key={key} className="reader-md-list">
                {block.items.map((item, li) => (
                  <li key={`${key}-ol-${li}`}>{renderInlineNodes(item, `${key}-ol-${li}`)}</li>
                ))}
              </ol>
            )
          case 'paragraph':
            return (
              <p key={key} className="reader-md-p">
                {renderInlineNodes(block.text, key)}
              </p>
            )
          case 'literal-block':
            return (
              <pre key={key} className="reader-literal-fallback">
                {block.text}
              </pre>
            )
        }
      })}
    </div>
  )
}
