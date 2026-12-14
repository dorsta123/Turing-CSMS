import { scryptSync } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  generateAuthKey,
  hashAuthKey,
  verifyAuthKey,
} from '../../../apps/server/src/auth/auth-key.js'

describe('generating a key', () => {
  it('is different every time', () => {
    const keys = new Set(Array.from({ length: 100 }, generateAuthKey))
    expect(keys.size).toBe(100)
  })

  it('is safe in a URL, a header and a config field', () => {
    for (const key of Array.from({ length: 50 }, generateAuthKey)) {
      expect(key).toMatch(/^[A-Za-z0-9_-]+$/)
      // A colon would break HTTP Basic, which joins user and password with one.
      expect(key).not.toContain(':')
      expect(encodeURIComponent(key)).toBe(key)
    }
  })

  it('is long enough to be worth guessing at', () => {
    // 24 random bytes is 192 bits of entropy.
    expect(generateAuthKey().length).toBeGreaterThanOrEqual(32)
  })
})

describe('hashing', () => {
  it('never stores the key itself', () => {
    const key = generateAuthKey()
    expect(hashAuthKey(key)).not.toContain(key)
  })

  it('salts, so the same key hashes differently every time', () => {
    const key = 'same-key'
    expect(hashAuthKey(key)).not.toBe(hashAuthKey(key))
  })

  it('carries its parameters, so the cost can be raised later', () => {
    const [algorithm, cost, blockSize, parallelism] = hashAuthKey('k').split('$')
    expect(algorithm).toBe('scrypt')
    expect(Number(cost)).toBeGreaterThanOrEqual(16_384)
    expect(Number(blockSize)).toBe(8)
    expect(Number(parallelism)).toBe(1)
  })
})

describe('verifying', () => {
  it('accepts the right key', () => {
    const key = generateAuthKey()
    expect(verifyAuthKey(key, hashAuthKey(key))).toBe(true)
  })

  it('rejects the wrong key', () => {
    expect(verifyAuthKey('wrong', hashAuthKey('right'))).toBe(false)
  })

  it('rejects a key that is merely a prefix of the right one', () => {
    const key = generateAuthKey()
    expect(verifyAuthKey(key.slice(0, -1), hashAuthKey(key))).toBe(false)
  })

  it('rejects an empty key', () => {
    expect(verifyAuthKey('', hashAuthKey('something'))).toBe(false)
  })

  it('rejects a valid digest labelled as an algorithm we do not speak', () => {
    // Relabelling is not a corruption the hash itself reveals: the digest
    // below is a genuine scrypt one. Verifying it anyway would mean the label
    // is decoration, and a future bcrypt column would silently be treated as
    // scrypt.
    const key = generateAuthKey()
    const relabelled = ['bcrypt', ...hashAuthKey(key).split('$').slice(1)].join('$')
    expect(verifyAuthKey(key, relabelled)).toBe(false)
  })

  it('reads the cost from the stored hash rather than assuming the current one', () => {
    // This is the whole reason the parameters travel with the hash: raising
    // the cost later must not invalidate every charger's existing credential.
    const key = 'portable'
    const salt = hashAuthKey(key).split('$')[4] ?? ''
    const derived = scryptSync(key, Buffer.from(salt, 'base64'), 32, { N: 1024, r: 8, p: 1 })
    const stored = ['scrypt', '1024', '8', '1', salt, derived.toString('base64')].join('$')

    expect(verifyAuthKey(key, stored)).toBe(true)
    expect(verifyAuthKey('other', stored)).toBe(false)
  })
})

describe('a corrupt stored hash denies rather than throws', () => {
  // The caller is a WebSocket upgrade handler. One bad row must refuse that
  // charger, not take the listener down for every other charger on the server.
  const corrupt = [
    '',
    'not-a-hash',
    'scrypt-only-four-parts',
    ['scrypt', '16384', '8'].join('$'),
    ['bcrypt', '16384', '8', '1', 'c2FsdA==', 'aGFzaA=='].join('$'),
    ['scrypt', 'notanumber', '8', '1', 'c2FsdA==', 'aGFzaA=='].join('$'),
    ['scrypt', '16384', '8', '1', '', ''].join('$'),
    ['scrypt', '0', '8', '1', 'c2FsdA==', 'aGFzaA=='].join('$'),
    // scrypt accepts N=0 but rejects a non-power-of-two, so this is the entry
    // that makes the library itself throw rather than merely mismatch.
    ['scrypt', '3', '8', '1', 'c2FsdA==', 'aGFzaA=='].join('$'),
    ['scrypt', '16384', '0', '0', 'c2FsdA==', 'aGFzaA=='].join('$'),
    ['', '', '', '', '', ''].join('$'),
  ]

  for (const [index, stored] of corrupt.entries()) {
    it(`rejects corrupt hash ${index}: ${JSON.stringify(stored)}`, () => {
      expect(() => verifyAuthKey('anything', stored)).not.toThrow()
      expect(verifyAuthKey('anything', stored)).toBe(false)
    })
  }
})
