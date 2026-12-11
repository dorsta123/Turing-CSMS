export const DEFAULT_BASE_PATH = '/ocpp16'

/**
 * Our own cap, not the specification's — OCPP-J does not bound the identity.
 * Long enough for any real charge box id, short enough that a hostile client
 * cannot make us key a map by a megabyte of path.
 */
export const MAX_IDENTITY_LENGTH = 128

export type PathParse =
  | { readonly ok: true, readonly identity: string, readonly extra: readonly string[] }
  | { readonly ok: false, readonly reason: string }

const splitSegments = (path: string): string[] =>
  path.split('/').filter(segment => segment.length !== 0)

/**
 * Pull the charge point's identity out of the request path.
 *
 * Kept as a pure function so the rules can be tested without opening a socket;
 * the listener is a thin wrapper over it.
 *
 * A charge point does not announce its name in a message — it puts it in the
 * URL it connects to (OCPP-J §3.1.1), as the last path segment, percent-encoded:
 *
 *     ws://host:9000/ocpp16/CS-KEBA-0001
 *
 * Segments between the base path and the identity are allowed and ignored. Real
 * deployments put a tenant or account id there, so
 * `/OCPP16/5be7fb271014d90008992f06/CS-KEBA-0001` has to work; the middle
 * segment comes back in `extra` for logging and is otherwise none of our
 * business.
 *
 * The base path is matched case-insensitively. The specification says nothing
 * about case, and chargers in the field use both `/ocpp16` and `/OCPP16`.
 */
export const parseConnectionPath = (
  url: string | undefined,
  basePath: string = DEFAULT_BASE_PATH
): PathParse => {
  if (url == null || url.length === 0) {
    return { ok: false, reason: 'request has no path' }
  }

  // Node gives origin-form for a normal request, so the target starts with a
  // single '/'. Anything else is refused explicitly rather than handed to the
  // URL parser, which would read a leading '//' as an authority: '//ocpp16/x'
  // parses with host 'ocpp16' and path '/x', and the base-path check below
  // would then be comparing against the wrong thing entirely.
  if (!url.startsWith('/') || url.startsWith('//')) {
    return { ok: false, reason: 'request path is not an origin-form path' }
  }

  let pathname: string
  try {
    // A relative request-target needs a base to parse against. The host is
    // discarded; only the path matters, and this drops any query or fragment.
    pathname = new URL(url, 'ws://listener.invalid').pathname
  } catch {
    return { ok: false, reason: 'request path is not a valid URL' }
  }

  const expected = splitSegments(basePath)
  const actual = splitSegments(pathname)

  if (actual.length < expected.length) {
    return { ok: false, reason: `path does not start with ${basePath}` }
  }
  for (const [index, segment] of expected.entries()) {
    if (actual[index]?.toLowerCase() !== segment.toLowerCase()) {
      return { ok: false, reason: `path does not start with ${basePath}` }
    }
  }

  const rest = actual.slice(expected.length)
  const raw = rest.at(-1)
  if (raw == null) {
    return { ok: false, reason: 'path carries no charge point identity' }
  }

  let identity: string
  try {
    identity = decodeURIComponent(raw)
  } catch {
    return { ok: false, reason: 'charge point identity is not valid percent-encoding' }
  }

  if (identity.length === 0) {
    return { ok: false, reason: 'charge point identity is empty' }
  }
  if (identity.length > MAX_IDENTITY_LENGTH) {
    return {
      ok: false,
      reason: `charge point identity exceeds ${MAX_IDENTITY_LENGTH} characters`,
    }
  }
  // A decoded identity containing a separator came in as %2F or %5C. It would
  // be ambiguous with a real path and is the shape path-traversal takes, so it
  // is refused rather than normalised.
  if (identity.includes('/') || identity.includes('\\')) {
    return { ok: false, reason: 'charge point identity contains a path separator' }
  }
  // eslint-disable-next-line no-control-regex -- control characters in an identity are never legitimate
  if (/[\u0000-\u001F\u007F]/.test(identity)) {
    return { ok: false, reason: 'charge point identity contains control characters' }
  }

  return { ok: true, identity, extra: rest.slice(0, -1) }
}
