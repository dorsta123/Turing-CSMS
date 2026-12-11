import { describe, expect, it, vi } from 'vitest'

/**
 * Lives in its own file because `vi.mock` applies to a whole module graph.
 *
 * A timing-safe comparison and a byte-by-byte one agree on every input, so no
 * assertion about the return value can tell them apart. A statistical timing
 * measurement could, in principle, but it would be flaky on a shared CI
 * machine and would fail for reasons unrelated to the code.
 *
 * So this asserts the call instead. That is testing an implementation detail,
 * which is usually the wrong thing to do — but here the implementation detail
 * *is* the security property, and leaving it unpinned means a future
 * refactor to `Buffer.equals` would pass every other test in the suite.
 */
vi.mock('node:crypto', async importOriginal => {
  const actual = await importOriginal<typeof import('node:crypto')>()
  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) }
})

const { timingSafeEqual } = await import('node:crypto')
const { generateAuthKey, hashAuthKey, verifyAuthKey } = await import(
  '../../../apps/server/src/auth/auth-key.js'
)

const spy = vi.mocked(timingSafeEqual)

describe('comparing a password', () => {
  it('uses a timing-safe comparison for the right key', () => {
    spy.mockClear()
    const key = generateAuthKey()
    expect(verifyAuthKey(key, hashAuthKey(key))).toBe(true)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('uses a timing-safe comparison for the wrong key too', () => {
    // The wrong-key path is the one an attacker drives, so it is the path
    // that matters most.
    spy.mockClear()
    expect(verifyAuthKey('wrong', hashAuthKey('right'))).toBe(false)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('compares the full digest, not a prefix of it', () => {
    spy.mockClear()
    const key = generateAuthKey()
    verifyAuthKey(key, hashAuthKey(key))
    const [left, right] = spy.mock.calls[0] ?? []
    expect((left as Buffer).length).toBe(32)
    expect((right as Buffer).length).toBe(32)
  })

  it('does not reach the comparison at all when the hash is malformed', () => {
    // A corrupt row is rejected before any derivation, so a database full of
    // junk cannot be used to make the server do scrypt work.
    spy.mockClear()
    expect(verifyAuthKey('anything', 'not-a-hash')).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })
})
