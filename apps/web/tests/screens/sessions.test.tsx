import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { jsonResponse } from '../helpers/fetch.js'
import { aCharger, aConnector, aFleet } from '../helpers/records.js'
import { renderAt } from '../helpers/render.js'
import { fakeEventSource } from '../helpers/stream.js'



describe('where the sessions screen lives', () => {
  it('answers at /sessions', async () => {
    routedFetch({ '/api/sessions': () => jsonResponse({ sessions: [] }) })
    renderAt('/sessions', { stream: fakeEventSource() })
    expect(await screen.findByRole('heading', { name: 'Sessions' })).toBeInTheDocument()
  })
})

const aSession = (overrides: Record<string, unknown> = {}) => ({
  ocppTransactionId: 412,
  chargerId: 1,
  chargerIdentity: 'CS-1',
  connectorId: 1,
  idTag: 'TAG-A',
  meterStart: 1_200,
  meterStop: 42_100,
  energyWh: 40_900,
  startedAt: '2026-12-24T08:30:00.000Z',
  stoppedAt: '2026-12-24T09:45:00.000Z',
  stopReason: 'Local',
  status: 'Completed',
  latestEnergyWh: 40_900,
  latestPowerW: null,
  chargerConnectionStatus: 'Online',
  chargerLastSeenAt: '2026-12-24T09:45:00.000Z',
  ...overrides,
})

/**
 * A fetch answered by URL rather than by call order.
 *
 * The screen asks for the sessions and the fleet at the same time, and which
 * lands first is not something this screen decides. A sequence-based stub would
 * make these tests fail on a detail neither the server nor the user can see.
 */
const routedFetch = (routes: Record<string, () => Response>) => {
  const fetchMock = vi.fn<typeof fetch>(async input => {
    const url = String(input)
    for (const [prefix, answer] of Object.entries(routes)) {
      if (url === prefix || url.startsWith(prefix + '?')) return answer()
    }
    return jsonResponse({ error: 'nothing stubbed: ' + url }, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const openSessions = async (
  sessions: unknown[] = [],
  extra: Record<string, () => Response> = {}
) => {
  const fetchMock = routedFetch({
    '/api/sessions': () => jsonResponse({ sessions }),
    '/api/chargers': () => jsonResponse(aFleet([aCharger({ identity: 'CS-1' })])),
    ...extra,
  })
  renderAt('/sessions', { stream: fakeEventSource() })
  await screen.findByRole('heading', { name: 'Sessions' })
  return fetchMock
}

const urlsOf = (fetchMock: ReturnType<typeof routedFetch>) =>
  fetchMock.mock.calls.map(call => String(call[0]))

describe('the list of sessions', () => {
  it('asks the server for them', async () => {
    const fetchMock = await openSessions([])
    expect(urlsOf(fetchMock)).toContain('/api/sessions')
  })

  it('says so plainly when there are none', async () => {
    await openSessions([])
    expect(await screen.findByText(/No charging sessions yet/i)).toBeInTheDocument()
  })

  it('shows a session as the charger reported it', async () => {
    await openSessions([aSession()])

    const row = await screen.findByRole('row', { name: /CS-1/ })
    expect(within(row).getByText('TAG-A')).toBeInTheDocument()
    expect(within(row).getByText('Completed')).toBeInTheDocument()
    expect(within(row).getByText('40.9 kWh')).toBeInTheDocument()
  })
})

describe('a session we never saw begin', () => {
  const orphan = () =>
    aSession({
      ocppTransactionId: 777_777,
      chargerIdentity: 'CS-ORPHAN',
      connectorId: null,
      meterStart: null,
      energyWh: null,
      startedAt: null,
      stopReason: 'PowerLoss',
      status: 'Orphaned',
      latestEnergyWh: null,
    })

  it('says its energy is unknown rather than showing it as nothing', async () => {
    await openSessions([orphan()])

    const row = await screen.findByRole('row', { name: /CS-ORPHAN/ })
    expect(within(row).getByText('Unknown')).toBeInTheDocument()
    // The failure that matters: 0.0 kWh reads as a measured figure, and an
    // orphan has no measurement at all.
    expect(within(row).queryByText('0.0 kWh')).not.toBeInTheDocument()
  })

  it('is marked Orphaned, not Completed', async () => {
    await openSessions([orphan()])

    const row = await screen.findByRole('row', { name: /CS-ORPHAN/ })
    expect(within(row).getByText('Orphaned')).toBeInTheDocument()
    expect(within(row).queryByText('Completed')).not.toBeInTheDocument()
  })

  it('explains what an orphaned session is, where it is shown', async () => {
    await openSessions([orphan()])
    expect(
      await screen.findByText(/never saw begin|did not see begin|restarted/i)
    ).toBeInTheDocument()
  })

  it('does not explain orphans when there are none to explain', async () => {
    await openSessions([aSession()])
    expect(screen.queryByText(/never saw begin/i)).not.toBeInTheDocument()
  })
})

/**
 * A charge the charge point announced but never proved.
 *
 * Until these two statuses existed the row read `Active` and offered a stop
 * button that no charger would honour. The operator's question is "is this
 * actually charging", and the badge is where that is answered.
 */
describe('a session the charger announced but has not proven', () => {
  const announced = () =>
    aSession({
      ocppTransactionId: 901,
      status: 'Starting',
      meterStop: null,
      stoppedAt: null,
      stopReason: null,
      energyWh: null,
      latestEnergyWh: null,
      latestPowerW: null,
    })

  it('is shown as Starting rather than as a charge in progress', async () => {
    await openSessions([announced()])

    const row = await screen.findByRole('row', { name: /CS-1/ })
    expect(within(row).getByText('Starting')).toBeInTheDocument()
    expect(within(row).queryByText('Active')).not.toBeInTheDocument()
  })

  it('explains what the word means, rather than leaving it to be guessed', async () => {
    await openSessions([announced()])
    expect(
      await screen.findByText(/announced|not yet|no power|unconfirmed/i)
    ).toBeInTheDocument()
  })

  /**
   * It may well be charging: the proof simply has not arrived yet, and a
   * `Charging` status or a reading can be up to a sample interval behind. The
   * server accepts a stop for one of these, so withholding the button would
   * leave an operator unable to end a charge that is really running.
   */
  it('can still be stopped, because it may really be charging', async () => {
    await openSessions([announced()])

    const row = await screen.findByRole('row', { name: /CS-1/ })
    expect(within(row).getByRole('button', { name: /stop charge/i })).toBeInTheDocument()
  })

  it('offers no stop once it has been given up on', async () => {
    await openSessions([aSession({ ocppTransactionId: 902, status: 'Abandoned' })])

    const row = await screen.findByRole('row', { name: /CS-1/ })
    expect(within(row).queryByRole('button', { name: /stop charge/i })).not.toBeInTheDocument()
  })

  it('shows a charge that was given up on as Abandoned', async () => {
    await openSessions([aSession({ ocppTransactionId: 902, status: 'Abandoned' })])

    const row = await screen.findByRole('row', { name: /CS-1/ })
    expect(within(row).getByText('Abandoned')).toBeInTheDocument()
  })
})

/**
 * An unfinished session on a charger we have lost contact with.
 *
 * The status is not wrong — the charge may well be running, buffering its
 * readings until the charger reconnects — but reading `Active` as "charging
 * now" when we last heard from the charger eleven minutes ago is exactly the
 * kind of confident wrong answer this screen exists not to give.
 */
describe('a session on a charger that has gone quiet', () => {
  const unwatched = () =>
    aSession({
      ocppTransactionId: 903,
      status: 'Active',
      meterStop: null,
      stoppedAt: null,
      stopReason: null,
      energyWh: null,
      chargerConnectionStatus: 'Offline',
      chargerLastSeenAt: '2026-12-24T19:25:36.000Z',
    })

  it('says we are no longer watching it, beside the status', async () => {
    await openSessions([unwatched()])

    const row = await screen.findByRole('row', { name: /CS-1/ })
    expect(within(row).getByText(/not seen|no contact|last heard|unwitnessed/i)).toBeInTheDocument()
  })

  it('says nothing of the sort while the charger is on the line', async () => {
    await openSessions([aSession({ status: 'Active', stoppedAt: null })])

    const row = await screen.findByRole('row', { name: /CS-1/ })
    expect(within(row).queryByText(/not seen|no contact|last heard/i)).not.toBeInTheDocument()
  })

  /**
   * A finished session is a historical record. Whether its charger happens to
   * be reachable now says nothing about it, and marking it would be noise.
   */
  it('says nothing about a session that has already ended', async () => {
    await openSessions([aSession({ chargerConnectionStatus: 'Offline' })])

    const row = await screen.findByRole('row', { name: /CS-1/ })
    expect(within(row).queryByText(/not seen|no contact|last heard/i)).not.toBeInTheDocument()
  })
})

describe('starting a charge', () => {
  const startForm = () => within(screen.getByRole('region', { name: 'Start a charge' }))

  const queued = (commandId = 7) => () => jsonResponse({ commandId }, 202)

  it('asks the charger the operator picked, for the tag they typed', async () => {
    const user = userEvent.setup()
    const fetchMock = await openSessions([], {
      '/api/chargers/CS-1/commands': queued(),
    })

    await user.type(startForm().getByLabelText(/id tag/i), 'TAG-A')
    await user.click(startForm().getByRole('button', { name: /start charge/i }))

    const call = fetchMock.mock.calls.find(
      c => String(c[0]) === '/api/chargers/CS-1/commands'
    )
    expect(call, 'the start was never sent').toBeDefined()
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      action: 'RemoteStartTransaction',
      payload: { idTag: 'TAG-A', connectorId: 1 },
    })
  })

  it('will not send without an id tag, which no charger could act on', async () => {
    const user = userEvent.setup()
    const fetchMock = await openSessions([], {
      '/api/chargers/CS-1/commands': queued(),
    })

    await user.click(startForm().getByRole('button', { name: /start charge/i }))

    expect(
      fetchMock.mock.calls.some(c => String(c[0]).endsWith('/commands')),
      'an empty id tag must not reach the server'
    ).toBe(false)
  })

  /**
   * The connector's own report is the only evidence of physical reality the
   * screen has. Offering a start on a connector already charging produces a
   * session the charge point announces and then abandons, with no frame in
   * which to say so — so the offer is withdrawn rather than the result
   * explained afterwards.
   */
  it('will not offer a connector that is already charging', async () => {
    await openSessions([], {
      '/api/chargers': () =>
        jsonResponse(
          aFleet(
            [aCharger({ identity: 'CS-1', connectorCount: 2 })],
            [
              aConnector({ connectorNumber: 1, status: 'Charging' }),
              aConnector({ connectorNumber: 2, status: 'Preparing' }),
            ]
          )
        ),
    })

    const chooser = await screen.findByLabelText(/connector/i)
    const charging = within(chooser).getByRole('option', { name: /^1\b/ })
    expect(charging).toBeDisabled()
    expect(within(chooser).getByRole('option', { name: /^2\b/ })).not.toBeDisabled()
  })

  it('offers the first connector that could actually begin a charge', async () => {
    const user = userEvent.setup()
    const fetchMock = await openSessions([], {
      '/api/chargers/CS-1/commands': queued(),
      '/api/chargers': () =>
        jsonResponse(
          aFleet(
            [aCharger({ identity: 'CS-1', connectorCount: 2 })],
            [
              aConnector({ connectorNumber: 1, status: 'Charging' }),
              aConnector({ connectorNumber: 2, status: 'Preparing' }),
            ]
          )
        ),
    })

    await user.type(startForm().getByLabelText(/id tag/i), 'TAG-A')
    await user.click(startForm().getByRole('button', { name: /start charge/i }))

    const call = fetchMock.mock.calls.find(c => String(c[0]) === '/api/chargers/CS-1/commands')
    expect(JSON.parse(String(call?.[1]?.body)).payload).toEqual({
      idTag: 'TAG-A',
      connectorId: 2,
    })
  })

  it('cannot be sent at all when no connector is free, and says why', async () => {
    await openSessions([], {
      '/api/chargers': () =>
        jsonResponse(
          aFleet(
            [aCharger({ identity: 'CS-1', connectorCount: 2 })],
            [
              aConnector({ connectorNumber: 1, status: 'Charging' }),
              aConnector({ connectorNumber: 2, status: 'Faulted' }),
            ]
          )
        ),
    })

    expect(startForm().getByRole('button', { name: /start charge/i })).toBeDisabled()
    expect(await screen.findByText(/no connector .* free/i)).toBeInTheDocument()
  })

  it('says the request went to the charger, not that a charge began', async () => {
    const user = userEvent.setup()
    await openSessions([], { '/api/chargers/CS-1/commands': queued() })

    await user.type(startForm().getByLabelText(/id tag/i), 'TAG-A')
    await user.click(startForm().getByRole('button', { name: /start charge/i }))

    // The charger decides whether a charge actually starts, and says so in its
    // own StartTransaction. Claiming more here would be a lie the UI tells.
    expect(await screen.findByText(/asked CS-1 to start/i)).toBeInTheDocument()
  })
})

describe('stopping a charge', () => {
  const active = () =>
    aSession({
      ocppTransactionId: 412,
      status: 'Active',
      meterStop: null,
      stoppedAt: null,
      stopReason: null,
      energyWh: null,
      latestEnergyWh: 25_600,
      latestPowerW: 7_400,
    })

  const activeRow = async () => await screen.findByRole('row', { name: /CS-1/ })

  it('offers a stop only on a session that is running', async () => {
    await openSessions([aSession()])
    expect(
      within(await activeRow()).queryByRole('button', { name: /stop charge/i })
    ).not.toBeInTheDocument()
  })

  it('asks the server to stop the transaction the row names', async () => {
    const user = userEvent.setup()
    const fetchMock = await openSessions([active()], {
      '/api/chargers/CS-1/commands': () => jsonResponse({ commandId: 9 }, 202),
    })

    await user.click(within(await activeRow()).getByRole('button', { name: /stop charge/i }))

    const call = fetchMock.mock.calls.find(
      c => String(c[0]) === '/api/chargers/CS-1/commands'
    )
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      action: 'RemoteStopTransaction',
      payload: { transactionId: 412 },
    })
  })

  it('says it is waiting for approval, never that the charge stopped', async () => {
    const user = userEvent.setup()
    await openSessions([active()], {
      '/api/chargers/CS-1/commands': () => jsonResponse({ commandId: 9 }, 202),
    })

    await user.click(within(await activeRow()).getByRole('button', { name: /stop charge/i }))

    expect(await screen.findByText(/waiting for approval/i)).toBeInTheDocument()
    // The failure this gate exists to prevent: believing a charge ended when
    // only a request was queued.
    expect(screen.queryByText(/charge stopped|has stopped|stopped successfully/i)).toBeNull()
  })

  it('offers that pending request to be approved or rejected', async () => {
    const user = userEvent.setup()
    await openSessions([active()], {
      '/api/chargers/CS-1/commands': () => jsonResponse({ commandId: 9 }, 202),
      '/api/commands/9/approve': () => jsonResponse({ ok: true }),
    })

    await user.click(within(await activeRow()).getByRole('button', { name: /stop charge/i }))

    const pending = within(await screen.findByRole('region', { name: 'Waiting for approval' }))
    expect(pending.getByRole('button', { name: /approve/i })).toBeInTheDocument()
    expect(pending.getByRole('button', { name: /reject/i })).toBeInTheDocument()
  })

  it('sends the approval for the command it queued', async () => {
    const user = userEvent.setup()
    const fetchMock = await openSessions([active()], {
      '/api/chargers/CS-1/commands': () => jsonResponse({ commandId: 9 }, 202),
      '/api/commands/9/approve': () => jsonResponse({ ok: true }),
    })

    await user.click(within(await activeRow()).getByRole('button', { name: /stop charge/i }))
    const pending = within(await screen.findByRole('region', { name: 'Waiting for approval' }))
    await user.click(pending.getByRole('button', { name: /approve/i }))

    expect(urlsOf(fetchMock)).toContain('/api/commands/9/approve')
  })
})
