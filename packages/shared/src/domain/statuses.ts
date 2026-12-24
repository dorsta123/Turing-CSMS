/**
 * The vocabularies Phase 1 stores and the UI will display.
 *
 * Each is declared once, `as const`, so the array is the single source of
 * truth: the union type is derived from it, the database CHECK constraints are
 * generated from it, and a Zod enum validates against it. Adding a value in
 * one place therefore cannot leave another place behind.
 */

/** What we answer a charger's BootNotification with (OCPP RegistrationStatus). */
export const REGISTRATION_STATUSES = ['Pending', 'Accepted', 'Rejected'] as const
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number]

/**
 * Our own view of whether a charger is reachable. Not an OCPP concept: OCPP
 * has no "offline" message, because a charger that has gone silent cannot tell
 * us so. This is inferred from the socket and the heartbeat watchdog.
 */
export const CONNECTION_STATUSES = ['NeverSeen', 'Online', 'Offline'] as const
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number]

/** The nine states a connector can report (§4.9, StatusNotification.req). */
export const CONNECTOR_STATUSES = [
  'Available',
  'Preparing',
  'Charging',
  'SuspendedEVSE',
  'SuspendedEV',
  'Finishing',
  'Reserved',
  'Unavailable',
  'Faulted',
] as const
export type ConnectorStatus = (typeof CONNECTOR_STATUSES)[number]

/**
 * The fate of a call we made to a charger.
 *
 * `Accepted` and `Rejected` mirror what the charger answered; the last three
 * are ours, for the cases where no useful answer came back at all.
 */
export const COMMAND_STATUSES = [
  'Pending',
  'PendingApproval',
  'Accepted',
  'Rejected',
  'TimedOut',
  'Fulfilled',
  'Error',
] as const
export type CommandStatus = (typeof COMMAND_STATUSES)[number]

/**
 * What became of a charging transaction.
 *
 * Five values, and the first two are a deliberate split of what used to be one.
 *
 * `Starting` is a charge the charge point has *announced*. §5.12 and §4.8 give
 * it no frame in which to retract that announcement, so a connector that was
 * occupied, a cable never plugged in, or a tag its own local list refuses all
 * end the same way: silence. Treating the announcement as a charge is what let
 * a row read `Active` for ever with nothing charging.
 *
 * `Active` is therefore a charge we have *evidence* of — a `Charging` status on
 * that connector, or a MeterValues quoting the id. Only then does the word mean
 * what every screen and every agent already reads it to mean.
 *
 * `Abandoned` is an announcement that never earned that evidence. It is kept
 * rather than deleted because a charge point claiming starts it cannot honour is
 * precisely the misbehaviour a fleet report should show.
 *
 * `Orphaned` is the opposite fact and must not be confused with it: a session
 * that really happened and which we lost track of. A charger buffers frames
 * while offline and flushes them on reconnect, so a StopTransaction can arrive
 * for a transaction we never issued, or whose start we lost to a restart. Such
 * a session is recorded as such, with the parts we cannot know left null rather
 * than guessed.
 *
 * `Completed` is one we watched from end to end.
 */
export const TRANSACTION_STATUSES = [
  'Starting',
  'Active',
  'Completed',
  'Orphaned',
  'Abandoned',
] as const
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number]

/**
 * Connector states in which a charge cannot begin.
 *
 * Two different reasons, both ending in the same refusal.
 *
 * The first four mean a transaction is already there. `Charging` and the two
 * `Suspended` states are a session delivering, or ready to deliver, power;
 * `Finishing` is one that has ended with the cable still in. A charge point
 * asked to start a second transaction on such a connector answers Accepted,
 * announces a StartTransaction, and then abandons it — §5.12 gives it no frame
 * in which to retract the announcement, so the record we wrote stays Active for
 * ever. Refusing is what stops that record existing.
 *
 * The last three mean the socket cannot deliver power to this request at all:
 * broken, withdrawn from service, or held for somebody else.
 *
 * `Available`, `Preparing` and a null status are deliberately absent.
 * `Preparing` is the state a start is *for* — cable in, waiting on
 * authorization. `Available` means nothing is plugged in, which makes a start
 * premature rather than impossible: the charge point waits out its own
 * ConnectionTimeOut and nothing false is recorded, so refusing would forbid the
 * legitimate habit of starting before plugging in. A null status is a connector
 * that has never reported, where a refusal would be a guess dressed as a fact.
 *
 * Shared rather than server-only so the screen offering a start and the
 * endpoint refusing it cannot drift apart.
 */
export const UNSTARTABLE_STATUSES = [
  'Charging',
  'SuspendedEV',
  'SuspendedEVSE',
  'Finishing',
  'Faulted',
  'Unavailable',
  'Reserved',
] as const satisfies readonly ConnectorStatus[]

/** Whether a connector in this state could begin a charge. */
export const canStartCharge = (status: ConnectorStatus | null): boolean =>
  status == null || !(UNSTARTABLE_STATUSES as readonly string[]).includes(status)

/**
 * Whether a token may start a charge.
 *
 * Two values, not OCPP's five. `Expired` and `ConcurrentTx` are states we have
 * deliberately chosen not to model, and `Invalid` is what an unknown tag gets
 * without needing a row to say so.
 */
export const ID_TAG_STATUSES = ['Accepted', 'Blocked'] as const
export type IdTagStatus = (typeof ID_TAG_STATUSES)[number]

/**
 * How a call that actually went out came back.
 *
 * Narrower than `CommandStatus` because two of those values sit outside the
 * dispatch: `PendingApproval` is before a call is sent at all, and `Fulfilled`
 * is after it resolved, when the physical consequence was observed. Neither is
 * something a charger can answer, so neither belongs in the runner's result.
 */
export type CommandResolution = Exclude<
  CommandStatus,
  'Pending' | 'PendingApproval' | 'Fulfilled'
>
