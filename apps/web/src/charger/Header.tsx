import type { ChargerRecord } from '@turing/shared'

import { ConnectionBadge, RegistrationBadge } from '../fleet/StatusBadge.js'
import { fieldLabel, pageTitle, subtle, wire } from '../ui/styles.js'
import { exactTime, timeAgo } from '../ui/time.js'

const Fact = ({ label, children }: { label: string, children: React.ReactNode }) => (
  <div>
    <div className={fieldLabel}>{label}</div>
    <div className="mt-0.5 text-sm text-neutral-800">{children}</div>
  </div>
)

const unknown = <span className="text-neutral-400">unknown</span>

/**
 * Which charger this is, and whether we are talking to it.
 *
 * Sits above the tabs rather than in one of them, so that whichever tab is
 * open, the charger it acts on and its state are in view.
 */
export const Header = ({ charger }: { charger: ChargerRecord }) => (
  <header className="flex flex-wrap items-center gap-3">
    <h1 className={`${pageTitle} ${wire}`}>{charger.identity}</h1>
    <RegistrationBadge
      status={charger.registrationStatus}
      awaitingConfiguration={charger.needsOnboarding}
    />
    <ConnectionBadge status={charger.connectionStatus} />
    {charger.needsOnboarding && (
      <span className="text-xs font-medium text-amber-800">needs onboarding again</span>
    )}
  </header>
)

/**
 * Who this charger says it is.
 *
 * Everything here comes from the charger's own BootNotification, so it is all
 * absent until it has spoken once. `unknown` rather than an empty cell, because
 * an empty cell reads as a layout fault.
 */
export const Details = ({ charger, now }: { charger: ChargerRecord, now: Date }) => (
  <section aria-label="Details">
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      <Fact label="Vendor">{charger.vendor ?? unknown}</Fact>
      <Fact label="Model">{charger.model ?? unknown}</Fact>
      <Fact label="Firmware">{charger.firmwareVersion ?? unknown}</Fact>
      <Fact label="Last seen">
        <span title={exactTime(charger.lastSeenAt)}>{timeAgo(charger.lastSeenAt, now)}</span>
      </Fact>
    </div>

    <p className={`mt-3 ${subtle}`}>
      Heartbeat every {charger.heartbeatIntervalS}s · {charger.connectorCount} connector
      {charger.connectorCount === 1 ? '' : 's'} expected · created {exactTime(charger.createdAt)}
    </p>
  </section>
)
