import { describe, expect, it } from 'vitest'

import { parseBasicAuth } from '../../../apps/server/src/auth/basic-auth.js'

const encode = (value: string): string => `Basic ${Buffer.from(value, 'utf8').toString('base64')}`

describe('reading credentials', () => {
  it('reads a username and password', () => {
    expect(parseBasicAuth(encode('CS-1:secret'))).toEqual({
      username: 'CS-1',
      password: 'secret',
    })
  })

  it('accepts the scheme in any case, because chargers differ', () => {
    for (const scheme of ['Basic', 'basic', 'BASIC', 'bAsIc']) {
      const token = Buffer.from('CS-1:secret').toString('base64')
      expect(parseBasicAuth(`${scheme} ${token}`)).toEqual({
        username: 'CS-1',
        password: 'secret',
      })
    }
  })

  it('tolerates untidy whitespace', () => {
    const token = Buffer.from('CS-1:secret').toString('base64')
    expect(parseBasicAuth(`  Basic   ${token}  `)?.username).toBe('CS-1')
  })

  it('splits on the first colon, so a password may contain colons', () => {
    // RFC 7617: the username may not contain a colon, the password may.
    expect(parseBasicAuth(encode('CS-1:a:b:c'))).toEqual({
      username: 'CS-1',
      password: 'a:b:c',
    })
  })

  it('keeps a password of punctuation intact', () => {
    const password = 'p@ss w/ord+=&?#%'
    expect(parseBasicAuth(encode(`CS-1:${password}`))?.password).toBe(password)
  })

  it('reads a non-ASCII password', () => {
    // Rejecting these was the reason an earlier base64 round-trip check was
    // dropped: a charger with a non-ASCII password must still authenticate.
    expect(parseBasicAuth(encode('CS-1:pässwörd-日本'))?.password).toBe('pässwörd-日本')
  })
})

describe('refusing to read', () => {
  const unusable: [string, string | undefined][] = [
    ['no header at all', undefined],
    ['an empty header', ''],
    ['the wrong scheme', 'Bearer abc123'],
    ['a scheme with no token', 'Basic'],
    ['a scheme with only spaces after it', 'Basic   '],
    ['no colon in the decoded value', encode('justausername')],
    ['an empty username', encode(':secret')],
    ['an empty password', encode('CS-1:')],
    ['nothing but a colon', encode(':')],
    ['an empty decoded value', encode('')],
    ['two tokens', `Basic ${Buffer.from('CS-1:s').toString('base64')} extra`],
  ]

  for (const [description, header] of unusable) {
    it(`returns nothing for ${description}`, () => {
      expect(parseBasicAuth(header)).toBeUndefined()
    })
  }

  it('refuses another scheme even when its token would have parsed', () => {
    // 'Bearer abc123' is refused by accident: its token is not credentials.
    // This one is refused on purpose, which is the behaviour that matters.
    const token = Buffer.from('CS-1:secret').toString('base64')
    expect(parseBasicAuth(`Bearer ${token}`)).toBeUndefined()
    expect(parseBasicAuth(`Digest ${token}`)).toBeUndefined()
    expect(parseBasicAuth(`Basicx ${token}`)).toBeUndefined()
  })

  it('does not throw on a token that was never base64', () => {
    // Buffer.from decodes what it can and ignores the rest, so this yields
    // nonsense rather than an error — and nonsense fails verification.
    expect(() => parseBasicAuth('Basic !!!not-base64!!!')).not.toThrow()
  })
})
