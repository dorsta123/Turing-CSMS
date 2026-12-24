import { createColumnHelper } from '@tanstack/react-table'
import { Link } from 'react-router'

import { timeAgo } from '../ui/time.js'
import { wire } from '../ui/styles.js'
import { ConnectionBadge, RegistrationBadge } from './StatusBadge.js'
import { ConnectorChips } from './ConnectorChips.js'
import type { FleetRow } from './rows.js'

const column = createColumnHelper<FleetRow>()

/**
 * The fleet table's columns.
 *
 * Sorting is on the value rather than on what is rendered, which is why each
 * column declares an accessor: sorting badges by their markup would order
 * `Offline` before `Online` by accident of the alphabet and look deliberate.
 *
 * `now` is passed in rather than read here so that every row's "last seen" is
 * relative to the same instant, and so a test can state what time it is.
 *
 * Current session and assigned tariff — which PLAN.md lists — are absent: there
 * are no sessions until Phase 3 and no tariffs until Phase 4, and a column of
 * em dashes is worse than a column that is not there yet.
 */
export const fleetColumns = (now: Date) => [
  column.accessor(row => row.charger.identity, {
    id: 'identity',
    header: 'Identity',
    cell: info => (
      <Link
        to={`/chargers/${encodeURIComponent(info.getValue())}`}
        className={`${wire} font-medium text-neutral-900 underline-offset-2 hover:underline`}
      >
        {info.getValue()}
      </Link>
    ),
  }),

  column.accessor(row => row.charger, {
    id: 'registration',
    header: 'Registration',
    // The whole charger rather than its status alone: an approved charger is
    // still Pending until its configuration lands, and `needsOnboarding` is
    // the only thing that tells the two apart.
    cell: info => (
      <RegistrationBadge
        status={info.getValue().registrationStatus}
        awaitingConfiguration={info.getValue().needsOnboarding}
      />
    ),
  }),

  column.accessor(row => row.charger.connectionStatus, {
    id: 'connection',
    header: 'Connection',
    cell: info => <ConnectionBadge status={info.getValue()} />,
  }),

  column.accessor(row => row.connectors, {
    id: 'connectors',
    header: 'Connectors',
    enableSorting: false,
    cell: info => <ConnectorChips connectors={info.getValue()} />,
  }),

  column.accessor(row => row.charger.vendor ?? '', {
    id: 'model',
    header: 'Vendor / model',
    cell: info => {
      const { vendor, model } = info.row.original.charger
      // Both are null until the charger's first BootNotification: what the
      // operator typed at creation is not what the charger says it is.
      if (vendor == null && model == null) return <span className="text-neutral-400">unknown</span>
      return <span className="text-neutral-700">{[vendor, model].filter(Boolean).join(' ')}</span>
    },
  }),

  column.accessor(row => row.charger.lastSeenAt ?? '', {
    id: 'lastSeen',
    header: 'Last seen',
    cell: info => (
      <span className="text-neutral-600" title={info.row.original.charger.lastSeenAt ?? 'never'}>
        {timeAgo(info.row.original.charger.lastSeenAt, now)}
      </span>
    ),
  }),
]
