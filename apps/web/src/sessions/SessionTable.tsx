import { Link } from 'react-router'

import { card, wire } from '../ui/styles.js'
import { exactTime } from '../ui/time.js'
import { formatEnergy } from './energy.js'
import type { SessionRecord } from './records.js'
import { SessionStatusBadge } from './SessionStatusBadge.js'
import { UnwatchedNote } from './UnwatchedNote.js'

export interface SessionTableProps {
  readonly sessions: readonly SessionRecord[]
  /** Rendered for an Active session; absent leaves the column empty. */
  readonly renderAction?: (session: SessionRecord) => React.ReactNode
}

const HEADINGS = ['Charger', 'Connector', 'Id tag', 'Status', 'Energy', 'Started', 'Stopped', '']

/**
 * Every session as a row.
 *
 * A plain table rather than the sortable one the fleet uses: sessions arrive
 * newest first, which is the order an operator wants, and a second ordering
 * would only invite reading them in one that hides the recent ones.
 */
export const SessionTable = ({ sessions, renderAction }: SessionTableProps) => (
  <div className={`overflow-hidden ${card}`}>
    <table className="w-full text-left text-sm">
      <thead className="border-b border-neutral-200 bg-neutral-50">
        <tr>
          {HEADINGS.map((heading, index) => (
            <th
              // The action column has no heading to give; the others are unique.
              key={heading === '' ? `action-${index}` : heading}
              scope="col"
              className="px-4 py-2 font-medium text-neutral-600"
            >
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sessions.map(session => (
          <tr
            key={session.ocppTransactionId}
            className="border-b border-neutral-100 last:border-0"
          >
            <td className="px-4 py-2">
              <Link
                to={`/chargers/${encodeURIComponent(session.chargerIdentity)}`}
                className={`${wire} font-medium text-neutral-900 underline-offset-2 hover:underline`}
              >
                {session.chargerIdentity}
              </Link>
            </td>
            <td className="px-4 py-2">{session.connectorId ?? '—'}</td>
            <td className={`px-4 py-2 ${wire}`}>{session.idTag ?? '—'}</td>
            <td className="px-4 py-2">
              <SessionStatusBadge status={session.status} />
              <UnwatchedNote session={session} />
            </td>
            <td className="px-4 py-2">{formatEnergy(session.energyWh)}</td>
            <td className="px-4 py-2 text-neutral-600">{exactTime(session.startedAt)}</td>
            <td className="px-4 py-2 text-neutral-600">{exactTime(session.stoppedAt)}</td>
            <td className="px-4 py-2 text-right">{renderAction?.(session)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)
