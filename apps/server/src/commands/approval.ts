/**
 * Whether a command has to wait for a person before it reaches a charger.
 *
 * The gate is here, in the server, rather than in whatever is calling — an
 * agent that asks nicely before acting is a convention, and a convention is not
 * a guardrail. Anything holding an API token would otherwise bypass it: a
 * retry, a bug in a loop, curl.
 *
 * Two rules, and they are about consequence rather than about who is asking:
 *
 * `RemoteStopTransaction` always, because ending a charge is felt by whoever
 * is taking it and cannot be undone by sending the opposite command — the car
 * does not resume on its own.
 *
 * Anything naming a transaction, because a command that reaches into a session
 * in progress is acting on something physical and currently happening, whatever
 * the action is called. This also means a command added later is gated by
 * default if it carries a transaction, rather than being forgotten.
 *
 * Reading configuration, writing configuration and triggering a message are
 * not gated. They are reversible, they affect no session, and gating them
 * would train whoever approves to approve without reading.
 */
export const needsApproval = (action: string, payload: Record<string, unknown>): boolean =>
  action === 'RemoteStopTransaction' || typeof payload.transactionId === 'number'
