import { Approval } from '../charger/Approval.js'
import { AuthKey } from '../charger/AuthKey.js'
import { Configuration } from '../charger/Configuration.js'
import { Connectors } from '../charger/Connectors.js'
import { FrameLog } from '../charger/FrameLog.js'
import { Details } from '../charger/Header.js'
import { useChargerTab } from './ChargerDetail.js'

/**
 * The charger as it stands: what it said it is, whether it is let in, its
 * connectors, its traffic and its configuration.
 *
 * The frames are collected by the screen above the tabs, not here, so that
 * they survive a visit to the other tab.
 */
export const ChargerOverview = () => {
  const { detail, now, frames } = useChargerTab()
  const { charger, connectors, configKeys } = detail

  return (
    <div className="space-y-6">
      <Details charger={charger} now={now} />
      <Approval charger={charger} />
      <Connectors connectors={connectors} now={now} />
      <FrameLog log={frames} />
      <Configuration keys={configKeys} />
      <AuthKey identity={charger.identity} />
    </div>
  )
}
