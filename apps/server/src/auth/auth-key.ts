import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

/**
 * scrypt parameters. N=16384 is the Node default and takes single-digit
 * milliseconds, which is right here: this runs once per WebSocket upgrade, and
 * a charger reconnecting in a loop must not be able to saturate the CPU.
 */
const COST = 16_384
const BLOCK_SIZE = 8
const PARALLELISM = 1
const KEY_BYTES = 32
const SALT_BYTES = 16

/** Base64url, so the key survives a URL, a header and a config field alike. */
const KEY_BYTES_GENERATED = 24

/** Generate a password to show the operator once. */
export const generateAuthKey = (): string => randomBytes(KEY_BYTES_GENERATED).toString('base64url')

/**
 * Hash a password for storage, salt and parameters included.
 *
 * The parameters are stored with the hash rather than hard-coded at the
 * comparison site, so raising the cost later does not invalidate every
 * existing charger's credential.
 */
export const hashAuthKey = (key: string): string => {
  const salt = randomBytes(SALT_BYTES)
  const derived = scryptSync(key, salt, KEY_BYTES, {
    N: COST,
    r: BLOCK_SIZE,
    p: PARALLELISM,
  })
  return [
    'scrypt',
    COST.toString(),
    BLOCK_SIZE.toString(),
    PARALLELISM.toString(),
    salt.toString('base64'),
    derived.toString('base64'),
  ].join('$')
}

/**
 * Check a password against a stored hash.
 *
 * Returns false rather than throwing on a malformed hash: the caller is an
 * HTTP upgrade handler, and a corrupt row must deny the charger, not take the
 * listener down. The comparison is timing-safe, so a wrong password reveals
 * nothing about how much of it was right.
 */
export const verifyAuthKey = (key: string, stored: string): boolean => {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false
  }
  const [, costText, blockText, parallelText, saltText, expectedText] = parts
  const cost = Number(costText)
  const blockSize = Number(blockText)
  const parallelism = Number(parallelText)
  if (!Number.isInteger(cost) || !Number.isInteger(blockSize) || !Number.isInteger(parallelism)) {
    return false
  }
  let expected: Buffer
  try {
    expected = Buffer.from(expectedText ?? '', 'base64')
    if (expected.length === 0) {
      return false
    }
    const derived = scryptSync(key, Buffer.from(saltText ?? '', 'base64'), expected.length, {
      N: cost,
      r: blockSize,
      p: parallelism,
    })
    return timingSafeEqual(derived, expected)
  } catch {
    return false
  }
}
