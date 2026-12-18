import type { Publisher, ResolvedCommand } from '../events/publish.js'
import type { ConnectorStatusReport } from '../registry/status.js'
import type { CsmsEvents } from './events.js'

/**
 * Everything that happened, told to both audiences.
 *
 * Two things want to know when a charger boots: whoever started the server,
 * which writes a log line, and every open browser. Rather than make each part
 * of the registry take two callbacks, they take one — built here — and this is
 * the only file that knows there are two audiences at all.
 *
 * The caller's hook is invoked first. It is the process's own logging, and a
 * line about a boot should not arrive after the browser has already drawn it.
 */
export const withPublishing = (
  events: CsmsEvents | undefined,
  publisher: Publisher
): CsmsEvents & {
  readonly onStatus: (report: ConnectorStatusReport) => void
  readonly onCommandResolved: (command: ResolvedCommand) => void
} => ({
  onBoot: event => {
    events?.onBoot?.(event)
    publisher.chargerUpdated(event.chargerId)
  },

  onSkew: events?.onSkew,

  onConnectorMismatch: mismatch => {
    events?.onConnectorMismatch?.(mismatch)
    // The expected connector count just changed, which a fleet table shows.
    publisher.chargerUpdated(mismatch.chargerId)
  },

  onStatus: report => {
    publisher.connectorStatusChanged(report)
  },

  onOnboardingReport: report => {
    events?.onOnboardingReport?.(report)
    publisher.chargerUpdated(report.chargerId)
  },

  onOnboardingFailed: events?.onOnboardingFailed,

  onWentOffline: charger => {
    events?.onWentOffline?.(charger)
    publisher.chargerDisconnected(charger.id, charger.identity, 'silence')
  },

  onCommandResolved: command => {
    publisher.commandResolved(command)
  },
})
