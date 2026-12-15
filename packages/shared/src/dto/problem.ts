/**
 * One shape for every failure the API reports.
 *
 * `error` is for a person reading a log or a toast; `details` carries the
 * field-level complaints so a form can mark the offending input. Nothing here
 * echoes a stack trace or a SQL message — a client has no use for either and
 * they are how internals leak.
 *
 * It lives in shared rather than in the server because it is the one response
 * body every endpoint can return: the web app needs the same definition to
 * read it, and two copies would drift the moment a field is added.
 */
export interface Problem {
  readonly error: string
  readonly details?: readonly { readonly path: string, readonly message: string }[]
}
