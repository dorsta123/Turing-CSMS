import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { jsonResponse, stubFetch } from '../helpers/fetch.js'
import { renderAt } from '../helpers/render.js'
import { aCharger, aConnector, aFleet } from '../helpers/records.js'
import { fakeEventSource } from '../helpers/stream.js'

const twoChargers = () =>
  aFleet(
    [
      aCharger({ id: 1, identity: 'CS-ALPHA', registrationStatus: 'Pending' }),
      aCharger({
        id: 2,
        identity: 'CS-BETA',
        connectionStatus: 'Offline',
        vendor: null,
        model: null,
        lastSeenAt: null,
      }),
    ],
    [
      aConnector({ chargerId: 1, connectorNumber: 0, status: 'Available' }),
      aConnector({ chargerId: 1, connectorNumber: 1, status: 'Charging' }),
      aConnector({ chargerId: 1, connectorNumber: 2, status: 'Faulted' }),
      aConnector({ chargerId: 2, connectorNumber: 1, status: null }),
    ]
  )

const openFleet = async () => {
  stubFetch(jsonResponse(twoChargers()))
  const rendered = renderAt('/', { stream: fakeEventSource() })
  await screen.findByRole('link', { name: 'CS-ALPHA' })
  return rendered
}

/** The fleet as given, for a test that cares about one charger's own state. */
const openFleetOf = async (chargers: Parameters<typeof aFleet>[0]) => {
  stubFetch(jsonResponse(aFleet(chargers)))
  const rendered = renderAt('/', { stream: fakeEventSource() })
  await screen.findByRole('link', { name: chargers[0]?.identity ?? '' })
  return rendered
}

const rowFor = (identity: string): HTMLElement => {
  const cell = screen.getByRole('link', { name: identity })
  const row = cell.closest('tr')
  if (row == null) throw new Error(`no row for ${identity}`)
  return row
}

describe('the fleet table', () => {
  it('lists every charger', async () => {
    await openFleet()
    expect(screen.getByRole('link', { name: 'CS-ALPHA' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'CS-BETA' })).toBeInTheDocument()
  })

  it('links each charger to its own screen', async () => {
    await openFleet()
    expect(screen.getByRole('link', { name: 'CS-ALPHA' })).toHaveAttribute(
      'href',
      '/chargers/CS-ALPHA'
    )
  })

  it('shows both statuses', async () => {
    await openFleet()
    expect(within(rowFor('CS-ALPHA')).getByText('Pending')).toBeInTheDocument()
    expect(within(rowFor('CS-ALPHA')).getByText('Online')).toBeInTheDocument()
    expect(within(rowFor('CS-BETA')).getByText('Offline')).toBeInTheDocument()
  })

  it('shows one chip per socket, named by what it reported', async () => {
    await openFleet()
    const row = rowFor('CS-ALPHA')
    expect(within(row).getByLabelText('Connector 1: Charging')).toBeInTheDocument()
    expect(within(row).getByLabelText('Connector 2: Faulted')).toBeInTheDocument()
  })

  it('leaves connector 0 out of the chips, as it is the charge point itself', async () => {
    await openFleet()
    expect(within(rowFor('CS-ALPHA')).queryByLabelText(/Connector 0/)).not.toBeInTheDocument()
  })

  it('says so when a connector has reported nothing yet', async () => {
    await openFleet()
    expect(within(rowFor('CS-BETA')).getByLabelText('Connector 1: not reported')).toBeInTheDocument()
  })

  it('shows what the charger said it is, not what was typed at creation', async () => {
    await openFleet()
    expect(within(rowFor('CS-ALPHA')).getByText('Keba AG KC-P30')).toBeInTheDocument()
    expect(within(rowFor('CS-BETA')).getByText('unknown')).toBeInTheDocument()
  })

  it('says when each charger was last heard from', async () => {
    await openFleet()
    expect(within(rowFor('CS-BETA')).getByText('never')).toBeInTheDocument()
  })

  it('sorts by identity to begin with', async () => {
    await openFleet()
    const identities = screen
      .getAllByRole('row')
      .slice(1)
      .map(row => within(row).getByRole('link').textContent)
    expect(identities).toEqual(['CS-ALPHA', 'CS-BETA'])
  })

  it('reverses the order when the header is clicked', async () => {
    const user = userEvent.setup()
    await openFleet()

    await user.click(screen.getByRole('button', { name: 'Sort by Identity' }))

    const identities = screen
      .getAllByRole('row')
      .slice(1)
      .map(row => within(row).getByRole('link').textContent)
    expect(identities).toEqual(['CS-BETA', 'CS-ALPHA'])
  })

  it('sorts on the status itself rather than on how it is drawn', async () => {
    const user = userEvent.setup()
    await openFleet()

    await user.click(screen.getByRole('button', { name: 'Sort by Connection' }))

    const identities = screen
      .getAllByRole('row')
      .slice(1)
      .map(row => within(row).getByRole('link').textContent)
    expect(identities).toEqual(['CS-BETA', 'CS-ALPHA'])
  })

  it('does not offer to sort by connector chips', async () => {
    await openFleet()
    expect(screen.queryByRole('button', { name: 'Sort by Connectors' })).not.toBeInTheDocument()
  })
})

describe('an empty fleet', () => {
  it('says what to do about it', async () => {
    stubFetch(jsonResponse(aFleet([])))
    renderAt('/', { stream: fakeEventSource() })
    expect(await screen.findByText(/No chargers yet/)).toBeInTheDocument()
  })

  it('shows no table at all', async () => {
    stubFetch(jsonResponse(aFleet([])))
    renderAt('/', { stream: fakeEventSource() })
    await screen.findByText(/No chargers yet/)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('still offers to add one', async () => {
    stubFetch(jsonResponse(aFleet([])))
    renderAt('/', { stream: fakeEventSource() })
    expect(await screen.findByRole('link', { name: 'Add a charger' })).toHaveAttribute(
      'href',
      '/chargers/new'
    )
  })
})

describe('when the fleet cannot be read', () => {
  it('says why', async () => {
    stubFetch(jsonResponse({ error: 'the database is on fire' }, 500))
    renderAt('/', { stream: fakeEventSource() })
    expect(await screen.findByText('the database is on fire')).toBeInTheDocument()
  })
})

describe('staying live', () => {
  it('moves a charger to Accepted when the server says it was approved', async () => {
    const stream = fakeEventSource()
    stubFetch(jsonResponse(twoChargers()))
    renderAt('/', { stream })
    await screen.findByRole('link', { name: 'CS-ALPHA' })

    act(() => {
      stream.emit({
        type: 'charger.updated',
        at: '2026-12-15T12:00:00.000Z',
        charger: aCharger({ id: 1, identity: 'CS-ALPHA', registrationStatus: 'Accepted' }),
      })
    })

    // waitFor, not a bare assertion: a query notifies its observers on a
    // microtask, so the table has not been told anything when act() returns.
    await waitFor(() =>
      expect(within(rowFor('CS-ALPHA')).getByText('Accepted')).toBeInTheDocument()
    )
  })

  it('keeps the connector chips through a charger change', async () => {
    const stream = fakeEventSource()
    stubFetch(jsonResponse(twoChargers()))
    renderAt('/', { stream })
    await screen.findByRole('link', { name: 'CS-ALPHA' })

    act(() => {
      stream.emit({
        type: 'charger.updated',
        at: '2026-12-15T12:00:00.000Z',
        charger: aCharger({ id: 1, identity: 'CS-ALPHA', connectionStatus: 'Offline' }),
      })
    })

    await waitFor(() => expect(within(rowFor('CS-ALPHA')).getByText('Offline')).toBeInTheDocument())
    expect(within(rowFor('CS-ALPHA')).getByLabelText('Connector 1: Charging')).toBeInTheDocument()
  })
})

/**
 * The fleet table is where "still showing Pending" was actually seen.
 *
 * `Pending` on its own reads as "nobody has decided yet", which is wrong for a
 * charger somebody approved. The row has to distinguish a charger waiting on a
 * person from one waiting on its own configuration.
 */
describe('a charger that has been approved but not yet configured', () => {
  it('does not read as though it were still waiting on a decision', async () => {
    await openFleetOf([
      aCharger({
        id: 9,
        identity: 'CS-APPROVED',
        registrationStatus: 'Pending',
        needsOnboarding: true,
      }),
    ])

    const row = rowFor('CS-APPROVED')
    expect(within(row).queryByText('Pending')).not.toBeInTheDocument()
    expect(within(row).getByText('Approved, configuring')).toBeInTheDocument()
  })

  it('still reads as Pending when nobody has decided', async () => {
    await openFleetOf([
      aCharger({ id: 10, identity: 'CS-UNDECIDED', registrationStatus: 'Pending' }),
    ])

    expect(within(rowFor('CS-UNDECIDED')).getByText('Pending')).toBeInTheDocument()
  })
})
