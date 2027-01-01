import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkText, connectionsCopy, MCP_TOOLS } from './connections'

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8')

describe('the texts of the connections (N1)', () => {
  it('has a Chinese result for every check of the main process, and a remedy for a problem', () => {
    const source = read('src/core/integrations/llmWikiDiagnostics.ts')
    const ids = [...new Set([...source.matchAll(/\bid: '([^']+)'/gu)].map(([, id]) => id!))]
    expect(ids.sort()).toEqual([
      'env-override',
      'paper-directories',
      'required-files',
      'vault-root'
    ])
    for (const id of ids)
      for (const origin of ['env', 'custom', 'default'] as const) {
        const status = id === 'env-override' ? 'warning' : 'error'
        const { text, remedy } = checkText({ id, status }, origin)
        expect(text).toMatch(/\p{Script=Han}/u)
        expect(text).not.toContain('原因未知')
        expect(remedy).toMatch(/\p{Script=Han}/u)
        if (id === 'env-override') continue
        const passed = checkText({ id, status: 'ok' }, origin)
        expect(passed.text).toMatch(/\p{Script=Han}/u)
        expect(passed.remedy).toBeNull()
      }
  })

  it('says something about a check that it does not know', () => {
    expect(checkText({ id: 'new', status: 'ok' }, 'custom').text).toBe('有一项检查已通过。')
    expect(checkText({ id: 'new', status: 'error' }, 'custom').text).toContain('原因未知')
  })

  it('has the names of the three tools as the server registers them', () => {
    const names = [...read('src/mcp/server.ts').matchAll(/registerTool\(\s*'([^']+)'/gu)]
    expect(names.map(([, name]) => name)).toEqual(MCP_TOOLS)
    expect(connectionsCopy.mcpFacts.join('')).toContain('不包含密钥')
  })
})
