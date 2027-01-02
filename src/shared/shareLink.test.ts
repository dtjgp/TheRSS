import { describe, expect, it } from 'vitest'
import { shareLinkRequestSchema } from './shareLink'

const request = { title: 'Paper', url: 'https://arxiv.org/abs/2612.24109v1' }

describe('share link request', () => {
  it('accepts a title and a plain https link', () => {
    expect(shareLinkRequestSchema.parse(request)).toEqual(request)
  })
  it.each([
    ['another scheme', { ...request, url: 'http://arxiv.org/' }],
    ['a script', { ...request, url: 'javascript:alert(1)' }],
    ['a user name', { ...request, url: 'https://ada@arxiv.org/' }],
    ['a password', { ...request, url: 'https://:x@arxiv.org/' }],
    ['no address', { ...request, url: 'arxiv' }],
    ['a long address', { ...request, url: `https://arxiv.org/${'a'.repeat(2_048)}` }],
    ['no title', { ...request, title: '' }],
    ['a long title', { ...request, title: 'a'.repeat(1_001) }],
    ['another field', { ...request, file: '/tmp/x' }]
  ])('refuses %s', (_name, candidate) => {
    expect(() => shareLinkRequestSchema.parse(candidate)).toThrow()
  })
})
