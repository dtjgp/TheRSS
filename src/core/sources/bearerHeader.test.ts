import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import { redactSourceError } from '../security/redactSourceError'
import { bearerHeader } from './bearerHeader'

const [first, second] = [
  ['synthetic', 'first'].join('-'),
  ['synthetic', 'second'].join('-')
] as const

describe('the header with the credential of a source', () => {
  it.each([undefined, '', ' \r\n\t'])('is absent without a credential: %j', (credential) => {
    expect(bearerHeader('Example', credential)).toEqual({})
  })

  it.each([first, ` ${first} `, `\r\n${first}\n`, `\t${first}\t`])(
    'has a credential in one line without what is around it: %j',
    (credential) => {
      expect(bearerHeader('Example', credential)).toEqual({ Authorization: `Bearer ${first}` })
    }
  )

  it.each(['\n', '\r\n', '\r', ' ', '\t', '\0', '\u007f', '\u0085', '\u00a0', '\u2028'])(
    'is refused with fixed words when this is inside: %j',
    (inside) => {
      let refusal: unknown
      try {
        bearerHeader('Example', `${first}${inside}${second}`)
      } catch (error) {
        refusal = error
      }
      const words =
        'The Example credential has a space, a line break or a control character in it. Nothing was requested.'
      expect(refusal).toEqual(new Error(words))
      expect(inspect(refusal, { showHidden: true })).not.toMatch(/synthetic/u)
      // The text that is stored about it stays readable.
      expect(redactSourceError(words)).toBe(words)
    }
  )
})
