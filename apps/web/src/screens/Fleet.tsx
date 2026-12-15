import { Link } from 'react-router'
import { useMemo } from 'react'

import { ChargerTable } from '../fleet/ChargerTable.js'
import { toFleetRows } from '../fleet/rows.js'
import { useChargers } from '../query/chargers.js'
import { buttonPrimary, card, pageTitle, subtle } from '../ui/styles.js'

/**
 * Every charger, live.
 *
 * Nothing on this screen polls. The rows come from the query cache, which the
 * event stream writes into as chargers connect, boot, are approved and go
 * quiet — so a tab left open on this screen stays true without asking.
 */
export const Fleet = () => {
  const fleet = useChargers()
  const rows = useMemo(() => toFleetRows(fleet.data), [fleet.data])

  // One instant for the whole table: rows rendering "4m ago" and "5m ago" from
  // two different nows would be reporting a difference that is not there.
  const now = useMemo(() => new Date(), [fleet.dataUpdatedAt])

  return (
    <section>
      <div className="flex items-center justify-between">
        <h1 className={pageTitle}>Fleet</h1>
        <Link to="/chargers/new" className={buttonPrimary}>
          Add a charger
        </Link>
      </div>

      {fleet.isPending && <p className={`mt-4 ${subtle}`}>Loading…</p>}
      {fleet.isError && <p className="mt-4 text-sm text-red-600">{fleet.error.message}</p>}

      {fleet.data != null &&
        (rows.length === 0 ? (
          <p className={`mt-4 p-6 text-center ${card} ${subtle}`}>
            No chargers yet. Add one, then point it at the address we give you.
          </p>
        ) : (
          <div className="mt-4">
            <ChargerTable rows={rows} now={now} />
          </div>
        ))}
    </section>
  )
}
