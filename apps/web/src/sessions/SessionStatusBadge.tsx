import type { SessionStatus } from './records.js'

const BADGE = 'inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset'

/**
 * Five states, three weights of attention.
 *
 * `Active` is green because it is the one thing here we have evidence of: power
 * measured, not power promised. `Completed` is the ordinary outcome and is left
 * uncoloured, as the fleet's Online is.
 *
 * `Starting` is deliberately *not* green. The charge point has announced a
 * charge and nothing has yet proved it began; sky reads as "in progress,
 * unconfirmed" without claiming the charge is happening, which is the whole
 * reason the status exists.
 *
 * `Orphaned` and `Abandoned` both want the eye, and are amber for different
 * reasons. Orphaned is a real session whose end we lost, so its energy is
 * unknowable and anything read off it is incomplete. Abandoned is a charge that
 * never happened at all — the charger said it would start and then did not,
 * which is the charger misbehaving and worth seeing.
 */
const STATUS: Record<SessionStatus, string> = {
  Starting: 'bg-sky-50 text-sky-800 ring-sky-200',
  Active: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  Completed: 'bg-neutral-100 text-neutral-700 ring-neutral-200',
  Orphaned: 'bg-amber-50 text-amber-800 ring-amber-200',
  Abandoned: 'bg-amber-50 text-amber-800 ring-amber-200',
}

export const SessionStatusBadge = ({ status }: { status: SessionStatus }) => (
  <span className={`${BADGE} ${STATUS[status]}`}>{status}</span>
)
