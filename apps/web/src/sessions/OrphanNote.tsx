import type { SessionRecord } from './records.js'

/**
 * What the unusual statuses mean, said once, and only when one is on screen.
 *
 * An operator meeting "Orphaned" or "Starting" beside a blank energy column has
 * no way to tell a bug from a faithful record of something we genuinely cannot
 * know. Each note is conditional because an explanation of a state nothing is
 * in is noise that teaches people to stop reading notes.
 *
 * Two notes rather than one: an announced charge and a lost one are opposite
 * facts, and a single paragraph covering both would blur exactly the
 * distinction they exist to draw.
 */
const NOTE = 'rounded-md border px-4 py-3 text-sm'

export const OrphanNote = ({ sessions }: { sessions: readonly SessionRecord[] }) => {
  const has = (status: SessionRecord['status']) =>
    sessions.some(session => session.status === status)

  return (
    <>
      {(has('Starting') || has('Abandoned')) && (
        <p role="note" className={`${NOTE} border-sky-200 bg-sky-50 text-sky-800`}>
          A <strong>starting</strong> session is one the charger has announced but not yet
          proven: no meter reading and no <em>Charging</em> status have arrived for it, so we do
          not know that power is flowing. One that never proves itself is given up on as{' '}
          <strong>abandoned</strong> — a charge the charger said it would begin and did not.
        </p>
      )}

      {has('Orphaned') && (
        <p role="note" className={`${NOTE} border-amber-200 bg-amber-50 text-amber-800`}>
          An <strong>orphaned</strong> session is one we never saw begin — the charger reported
          its end for a transaction we never issued, usually because the CSMS restarted
          mid-session or the charger replayed a buffered message. Its energy is genuinely
          unknown rather than zero.
        </p>
      )}
    </>
  )
}
