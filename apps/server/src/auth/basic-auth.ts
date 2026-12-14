/**
 * HTTP Basic credentials, as RFC 7617 defines them.
 *
 * The password may contain a colon and the username may not, because the
 * decoded form is `user:password` and the *first* colon is the separator. A
 * charger whose identity contained a colon could therefore never authenticate,
 * which is why the identity pattern in @turing/shared excludes it.
 */
export interface BasicCredentials {
  readonly username: string
  readonly password: string
}

/**
 * Parse an Authorization header, or return undefined if there is nothing
 * usable in it.
 *
 * Everything malformed collapses to undefined rather than throwing or
 * distinguishing cases. The caller answers 401 either way, and telling a
 * client *how* its credentials were malformed helps an attacker more than it
 * helps a charger.
 *
 * A token that is not valid base64 is not rejected here. Buffer.from decodes
 * what it can and ignores the rest, so it yields a nonsense username and
 * password, which then fail verification — the same 401, without a
 * round-trip check that would also reject a password whose bytes are not UTF-8.
 */
export const parseBasicAuth = (header: string | undefined): BasicCredentials | undefined => {
  if (header == null) {
    return undefined
  }
  // The scheme is case-insensitive (RFC 7235 §2.1) and some chargers send
  // `basic`. Exactly one space is the norm; be liberal about whitespace.
  const token = /^\s*basic\s+(\S+)\s*$/i.exec(header)?.[1]
  if (token == null) {
    return undefined
  }

  const decoded = Buffer.from(token, 'base64').toString('utf8')
  const separator = decoded.indexOf(':')
  if (separator <= 0) {
    // No colon at all, or an empty username.
    return undefined
  }
  const password = decoded.slice(separator + 1)
  if (password.length === 0) {
    return undefined
  }
  return { username: decoded.slice(0, separator), password }
}
