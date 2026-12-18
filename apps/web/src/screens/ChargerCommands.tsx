import { ChangeConfiguration } from '../charger/ChangeConfiguration.js'
import { FrameLog } from '../charger/FrameLog.js'
import { GetConfiguration } from '../charger/GetConfiguration.js'
import { TriggerMessage } from '../charger/TriggerMessage.js'
import { wire } from '../ui/styles.js'
import { useChargerTab } from './ChargerDetail.js'

/**
 * Commands an operator sends to the charger, one card per OCPP command.
 *
 * GetConfiguration, ChangeConfiguration and TriggerMessage so far; the rest of
 * §5.4 arrives with Phase 5.
 *
 * The live frames are here as well as on the overview, because this is where
 * an operator wants to watch a command go out and the charger's answer come
 * back. It is the same log, so both tabs show the same lines.
 */
export const ChargerCommands = () => {
  const { detail, frames } = useChargerTab()
  const online = detail.charger.connectionStatus === 'Online'

  return (
    <div className="space-y-6">
      <section aria-label="Remote commands" className="space-y-4">
        {/* Said once, above every command, rather than in each card: the
            buttons below are all disabled for the same reason. */}
        {!online && (
          <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <span className={wire}>{detail.charger.identity}</span> is not connected. Commands need a
            live connection.
          </p>
        )}
        <GetConfiguration charger={detail.charger} />
        <ChangeConfiguration charger={detail.charger} configKeys={detail.configKeys} />
        <TriggerMessage charger={detail.charger} />
      </section>
      <FrameLog log={frames} />
    </div>
  )
}
