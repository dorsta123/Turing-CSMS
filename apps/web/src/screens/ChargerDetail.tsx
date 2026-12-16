import { useMemo } from 'react'
import { useParams } from 'react-router'

import { Approval } from '../charger/Approval.js'
import { AuthKey } from '../charger/AuthKey.js'
import { Configuration } from '../charger/Configuration.js'
import { Connectors } from '../charger/Connectors.js'
import { FrameLog } from '../charger/FrameLog.js'
import { Header } from '../charger/Header.js'
import { useCharger } from '../query/chargers.js'
import { pageTitle, subtle, wire } from '../ui/styles.js'

/**
 * One charger's workspace.
 *
 * Everything on it comes from a single detail query, so the charger, its
 * connectors and its configuration are all the same moment in time — three
 * queries would render three.
 *
 * The frame log is the exception: it reads the event stream directly, because
 * frames are not state to be cached. It is mounted under the same identity, so
 * it shows this charger's traffic and nobody else's.
 */
export const ChargerDetail = () => {
  const { identity } = useParams()
  const detail = useCharger(identity)
  const now = useMemo(() => new Date(), [detail.dataUpdatedAt])

  if (detail.isPending) {
    return (
      <p className={subtle}>
        Loading <span className={wire}>{identity}</span>…
      </p>
    )
  }

  if (detail.isError) {
    return (
      <section>
        <h1 className={pageTitle}>
          <span className={wire}>{identity}</span>
        </h1>
        <p className="mt-2 text-sm text-red-600">{detail.error.message}</p>
      </section>
    )
  }

  const { charger, connectors, configKeys } = detail.data

  return (
    <div className="space-y-6">
      <Header charger={charger} now={now} />
      <Approval charger={charger} />
      <Connectors connectors={connectors} now={now} />
      <FrameLog identity={charger.identity} />
      <Configuration keys={configKeys} />
      <AuthKey identity={charger.identity} />
    </div>
  )
}
