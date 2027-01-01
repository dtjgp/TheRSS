import { inspect } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import { fetchConfiguredSourceBatch } from '../core/sources/catalog/configuredSourceAdapter'
import { fetchGitHubRadarItems } from '../core/sources/github/githubClient'
import { fetchHuggingFaceSignals } from '../core/sources/huggingface/huggingFaceClient'
import { githubTokenFromEnvironment, huggingFaceTokenFromEnvironment } from './sourceCredentials'
import { twoWindows } from './twoWindows.testSupport'

/**
 * A credential that was copied with a line break in it cannot be sent. The error of the platform
 * for such a header has the whole value, and only its first line looks like a credential.
 */
const HUGGING_FACE = 'folo:64'
const FIRST = ['synthetic', 'first', '5c1e'].join('-')
const SECOND = ['synthetic', 'second', '9a7d'].join('-')
const request = { intent: 'pruning', runner: 'codex' as const }

/** The real clients with a transport that checks the headers as the platform does. */
async function appWith(token: string) {
  const app = await twoWindows()
  const sent = vi.fn(async (url: unknown, init?: RequestInit): Promise<Response> => {
    new Request(String(url), init)
    throw new Error('There is no network in a test')
  })
  const fetcher = sent as unknown as typeof fetch
  app.credentials.mockReturnValue({
    githubToken: githubTokenFromEnvironment({ THERSS_GITHUB_TOKEN: token }),
    huggingFaceToken: huggingFaceTokenFromEnvironment({ THERSS_HUGGINGFACE_TOKEN: token })
  })
  app.steps.configuredSource = (definition, profile, options) =>
    fetchConfiguredSourceBatch(definition, profile, options, {
      fetchHuggingFace: (given) => fetchHuggingFaceSignals({ ...given, fetcher })
    })
  app.steps.foundRepositories = (interest, options) =>
    fetchGitHubRadarItems(
      { ...interest, keywords: ['structured pruning'] },
      { ...options, fetcher }
    )
  return { app, api: app.old.api, sent }
}

const expectNoPart = (...shown: unknown[]) => {
  const text = shown.map((one) => inspect(one, { depth: null, showHidden: true })).join('\n')
  for (const part of [FIRST, SECOND]) expect(text).not.toContain(part)
}

describe.each([
  ['LF', '\n'],
  ['CRLF', '\r\n']
])('a credential with %s inside', (_, lineBreak) => {
  const token = ` ${FIRST}${lineBreak}${SECOND}\n`

  it('is not sent by a refresh, and no part of it is stored or shown', async () => {
    const { app, api, sent } = await appWith(token)
    const refusal = await api.refreshSourceContent(HUGGING_FACE).then(
      () => null,
      (error: unknown) => error
    )
    expect(refusal).toEqual(new Error('The source could not be refreshed'))
    const rows = app.lab.rows('SELECT * FROM source_run')
    const message = expect.stringMatching(
      /^The Hugging Face credential .* Nothing was requested\.$/
    )
    expect(rows).toMatchObject([{ source: HUGGING_FACE, status: 'failed', error_message: message }])
    const state = (await api.getSourceHealth())[HUGGING_FACE]!
    expect(state).toMatchObject({ status: 'failed', errorMessage: message })
    expectNoPart(refusal, rows, state)
    expect(sent).not.toHaveBeenCalled()
  })

  it('is not sent by a search, and the other source still answers', async () => {
    const { app, api, sent } = await appWith(token)
    const sources = ['arxiv' as const, 'github' as const, HUGGING_FACE as 'folo:64']
    const found = await api.searchDiscover({ ...request, sources }, crypto.randomUUID())
    const stored = app.lab.repository.getDiscoverSnapshot(found.id)
    for (const { sourceOutcomes } of [found, stored!])
      expect(sourceOutcomes).toMatchObject({
        arxiv: { status: 'healthy' },
        github: {
          status: 'failed',
          error: expect.stringMatching(/^The GitHub credential .* Nothing was requested\.$/)
        },
        [HUGGING_FACE]: {
          status: 'failed',
          error: expect.stringMatching(/^The Hugging Face credential .* was requested\.$/)
        }
      })
    const tables = ['discover_session', 'source_run'].map((table) =>
      app.lab.rows(`SELECT * FROM ${table}`)
    )
    expectNoPart(found, stored, tables, await api.getSourceHealth())
    expect(sent).not.toHaveBeenCalled()
  })
})

describe('a credential in one line', () => {
  it('is sent without the spaces and line breaks around it', async () => {
    const { api, sent } = await appWith(` \r\n${FIRST}\n`)
    await expect(api.refreshSourceContent(HUGGING_FACE)).rejects.toThrow('could not be refreshed')
    await api.searchDiscover({ ...request, sources: ['github'] }, crypto.randomUUID())
    const headers = sent.mock.calls.map(([url, init]) => [
      new URL(String(url)).host,
      new Headers(init?.headers).get('Authorization')
    ])
    expect(new Set(headers.map(([host]) => host))).toEqual(
      new Set(['huggingface.co', 'api.github.com'])
    )
    for (const [, value] of headers) expect(value).toBe(`Bearer ${FIRST}`)
  })
})
