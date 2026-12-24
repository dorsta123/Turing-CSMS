import type { ConnectionStatus, RegistrationStatus } from '@turing/shared'

const BADGE = 'inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset'

const REGISTRATION: Record<RegistrationStatus, string> = {
  Pending: 'bg-amber-50 text-amber-800 ring-amber-200',
  Accepted: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  Rejected: 'bg-red-50 text-red-700 ring-red-200',
}

/**
 * Online is not green.
 *
 * A charger being reachable is not an achievement, and colouring it like one
 * would put a wall of green next to the statuses that actually need reading.
 * Offline is what wants the eye, so only it is coloured.
 */
const CONNECTION: Record<ConnectionStatus, string> = {
  NeverSeen: 'bg-white text-neutral-500 ring-neutral-200',
  Online: 'bg-neutral-100 text-neutral-700 ring-neutral-200',
  Offline: 'bg-red-50 text-red-700 ring-red-200',
}

/**
 * `Pending` means two different things, and the difference is the operator's.
 *
 * On its own it reads as "nobody has decided yet". But §4.2.1's `Pending` is
 * also what an approved charger sits in while its configuration is written —
 * and approval does not move the row off `Pending`, it only sets
 * `needsOnboarding`. A charger waiting on a person and one waiting on its own
 * setup looked identical, so an approved charger read as undecided and was
 * offered for approval again.
 *
 * The colour is unchanged: both are amber, because both are unfinished. Only
 * the word says which.
 */
export const RegistrationBadge = ({
  status,
  awaitingConfiguration = false,
}: {
  status: RegistrationStatus
  awaitingConfiguration?: boolean
}) => (
  <span className={`${BADGE} ${REGISTRATION[status]}`}>
    {status === 'Pending' && awaitingConfiguration ? 'Approved, configuring' : status}
  </span>
)

export const ConnectionBadge = ({ status }: { status: ConnectionStatus }) => (
  <span className={`${BADGE} ${CONNECTION[status]}`}>{status}</span>
)
