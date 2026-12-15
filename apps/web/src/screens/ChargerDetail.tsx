import { useParams } from 'react-router'

import { useCharger } from '../query/chargers.js'
import { pageTitle, subtle, wire } from '../ui/styles.js'

/**
 * One charger's workspace.
 *
 * A placeholder until subpart 2.7. It reads the detail query already, because
 * the one thing worth proving now is that a route parameter reaches the data
 * layer and comes back as a charger.
 */
export const ChargerDetail = () => {
  const { identity } = useParams()
  const charger = useCharger(identity)

  return (
    <section>
      <h1 className={pageTitle}>
        <span className={wire}>{identity}</span>
      </h1>
      {charger.isPending && <p className={`mt-2 ${subtle}`}>Loading…</p>}
      {charger.isError && <p className="mt-2 text-sm text-red-600">{charger.error.message}</p>}
      {charger.data != null && (
        <p className={`mt-2 ${subtle}`}>
          {charger.data.charger.registrationStatus} · {charger.data.charger.connectionStatus} ·{' '}
          {charger.data.connectors.length} connectors
        </p>
      )}
    </section>
  )
}
