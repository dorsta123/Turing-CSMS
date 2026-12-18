import type { ConnectorRecord } from '@turing/shared'

import { colourFor, labelFor } from '../ui/connector-status.js'
import { card, fieldLabel, subtle } from '../ui/styles.js'
import { exactTime, timeAgo } from '../ui/time.js'

const BADGE = 'inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset'

/**
 * One card per connector, connector 0 included.
 *
 * Connector 0 is the charge point itself and is shown here, unlike on the
 * fleet: on this screen there is room to say so, and its status is the one that
 * says whether the whole unit is out of service.
 *
 * Both timestamps are available because they can disagree: the charger's own
 * time is the event time (§6.2), and ours is when it reached us. After an
 * outage a charger replays what it buffered, and the gap between the two is
 * how an operator sees that is what happened.
 */
export const Connectors = ({
  connectors,
  now,
}: {
  connectors: readonly ConnectorRecord[]
  now: Date
}) => (
  <section aria-label="Connectors">
    <h2 className={fieldLabel}>Connectors</h2>

    {connectors.length === 0 ? (
      <p className={`mt-2 p-4 ${card} ${subtle}`}>No connector rows for this charger.</p>
    ) : (
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {connectors.map(connector => (
          <div key={connector.connectorNumber} className={`p-3 ${card}`}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">
                {connector.connectorNumber === 0
                  ? 'Connector 0 — the charge point'
                  : `Connector ${connector.connectorNumber}`}
              </span>
              <span className={`${BADGE} ${colourFor(connector.status)}`}>
                {labelFor(connector.status)}
              </span>
            </div>

            <dl className={`mt-2 ${subtle}`}>
              <div className="flex gap-2">
                <dt>Error code</dt>
                <dd className="text-neutral-700">{connector.errorCode ?? '—'}</dd>
              </div>
              {connector.info != null && (
                <div className="flex gap-2">
                  <dt>Info</dt>
                  <dd className="text-neutral-700">{connector.info}</dd>
                </div>
              )}
              <div className="flex gap-2">
                <dt>Charger said</dt>
                <dd className="text-neutral-700" title={exactTime(connector.reportedAt)}>
                  {timeAgo(connector.reportedAt, now)}
                </dd>
              </div>
              <div className="flex gap-2">
                <dt>Reached us</dt>
                <dd className="text-neutral-700" title={exactTime(connector.receivedAt)}>
                  {timeAgo(connector.receivedAt, now)}
                </dd>
              </div>
            </dl>
          </div>
        ))}
      </div>
    )}
  </section>
)
