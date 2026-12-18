import type { ChargerDetailResponse } from '@turing/shared'
import { useMemo } from 'react'
import { NavLink, Outlet, useOutletContext, useParams } from 'react-router'

import { useFrameLog } from '../charger/FrameLog.js'
import type { FrameLog as FrameLogEntries } from '../charger/frames.js'
import { Header } from '../charger/Header.js'
import { useCharger } from '../query/chargers.js'
import { pageTitle, subtle, wire } from '../ui/styles.js'

/**
 * What every tab is handed: the one detail query's answer, when it came, and
 * the live frames — collected here, above the tabs, so switching tab keeps them.
 */
export interface ChargerTabContext {
  readonly detail: ChargerDetailResponse
  readonly now: Date
  readonly frames: FrameLogEntries
}

export const useChargerTab = (): ChargerTabContext => useOutletContext<ChargerTabContext>()

/**
 * Tabs as addresses rather than as state, so that a tab can be linked to,
 * survives a reload, and the back button goes back to the tab you came from.
 * They are links, so they are a `nav` of links and not an ARIA tablist: a
 * tablist promises arrow-key switching within one page, which this is not.
 */
const TABS = [
  { to: '', label: 'Overview', end: true },
  { to: 'commands', label: 'Remote commands', end: false },
] as const

const tabClass = ({ isActive }: { isActive: boolean }): string =>
  `-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
    isActive
      ? 'border-neutral-900 text-neutral-900'
      : 'border-transparent text-neutral-500 hover:border-neutral-300 hover:text-neutral-800'
  }`

/**
 * One charger's workspace: who it is and its state above, a tab below.
 *
 * Everything on it comes from a single detail query, so the charger, its
 * connectors and its configuration are all the same moment in time — three
 * queries would render three. The query lives here, above the tabs, so that
 * switching tab neither refetches nor shows a loading state.
 */
export const ChargerDetail = () => {
  const { identity } = useParams()
  const detail = useCharger(identity)
  const now = useMemo(() => new Date(), [detail.dataUpdatedAt])
  // Before the early returns: collecting starts the moment the screen opens,
  // not once the charger's details have loaded.
  const frames = useFrameLog(identity ?? '')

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

  const context: ChargerTabContext = { detail: detail.data, now, frames }

  return (
    <div className="space-y-6">
      <Header charger={detail.data.charger} />
      <nav aria-label="Charger" className="flex gap-2 border-b border-neutral-200">
        {TABS.map(tab => (
          <NavLink key={tab.label} to={tab.to} end={tab.end} className={tabClass}>
            {tab.label}
          </NavLink>
        ))}
      </nav>
      <Outlet context={context} />
    </div>
  )
}
