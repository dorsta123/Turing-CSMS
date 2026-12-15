import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ChargerListResponse } from '@turing/shared'
import { describe, expect, it } from 'vitest'

import { queryKeys } from '../../src/query/keys.js'

import { callOf, jsonResponse, stubFetch, stubPendingFetch } from '../helpers/fetch.js'
import { renderAt, testQueryClient } from '../helpers/render.js'
import { aCharger, aFleet } from '../helpers/records.js'
import { fakeEventSource } from '../helpers/stream.js'

const created = (identity = 'CS-NEW') =>
  jsonResponse(
    {
      identity,
      authKey: 'G4MNQt8MJH0zxSUTxYX4eyZEOdVwNs63',
      websocketUrl: `ws://localhost:9000/ocpp16/${identity}`,
      charger: aCharger({ id: 9, identity, registrationStatus: 'Pending' }),
    },
    201
  )

const openForm = () => renderAt('/chargers/new', { stream: fakeEventSource() })

const fillAndSubmit = async (
  user: ReturnType<typeof userEvent.setup>,
  identity: string
): Promise<void> => {
  await user.type(screen.getByLabelText('Identity'), identity)
  await user.click(screen.getByRole('button', { name: 'Create charger' }))
}

describe('the form', () => {
  it('starts with the defaults the schema declares', () => {
    openForm()
    expect(screen.getByLabelText('Connectors')).toHaveValue(1)
    expect(screen.getByLabelText('Heartbeat (seconds)')).toHaveValue(300)
  })

  it('says the charger will be created as Pending', () => {
    openForm()
    expect(screen.getByText(/created as Pending/)).toBeInTheDocument()
  })

  it('refuses an empty identity without asking the server', async () => {
    const user = userEvent.setup()
    const fetchMock = stubFetch(created())
    openForm()

    await user.click(screen.getByRole('button', { name: 'Create charger' }))

    expect(await screen.findByText(/identity must be 1-64 chars/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses an identity the API could never accept', async () => {
    const user = userEvent.setup()
    const fetchMock = stubFetch(created())
    openForm()

    // A slash would split the identity across two path segments.
    await fillAndSubmit(user, 'CS/1')

    expect(await screen.findByText(/identity must be 1-64 chars/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a connector count the API could never accept', async () => {
    const user = userEvent.setup()
    const fetchMock = stubFetch(created())
    openForm()

    await user.clear(screen.getByLabelText('Connectors'))
    await user.type(screen.getByLabelText('Connectors'), '0')
    await fillAndSubmit(user, 'CS-NEW')

    await waitFor(() => expect(fetchMock).not.toHaveBeenCalled())
  })

  it('sends what was typed', async () => {
    const user = userEvent.setup()
    const fetchMock = stubFetch(created())
    openForm()

    await user.clear(screen.getByLabelText('Heartbeat (seconds)'))
    await user.type(screen.getByLabelText('Heartbeat (seconds)'), '600')
    await fillAndSubmit(user, 'CS-NEW')

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(JSON.parse(String(callOf(fetchMock).init.body))).toEqual({
      identity: 'CS-NEW',
      connectorCount: 1,
      heartbeatIntervalS: 600,
    })
  })

  it('sends the counts as numbers, which is what the schema accepts', async () => {
    const user = userEvent.setup()
    const fetchMock = stubFetch(created())
    openForm()

    await user.clear(screen.getByLabelText('Connectors'))
    await user.type(screen.getByLabelText('Connectors'), '4')
    await fillAndSubmit(user, 'CS-NEW')

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    // An input yields a string; the schema wants a number, and a form that sent
    // "4" would be refused by its own resolver with nothing to show for it.
    expect(JSON.parse(String(callOf(fetchMock).init.body)).connectorCount).toBe(4)
  })

  it('cannot be submitted twice while the first attempt is in flight', async () => {
    const user = userEvent.setup()
    const fetchMock = stubPendingFetch()
    openForm()

    await fillAndSubmit(user, 'CS-NEW')

    const button = await screen.findByRole('button', { name: 'Creating…' })
    expect(button).toBeDisabled()
    await user.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not ask for what the charger will tell us itself', () => {
    openForm()
    // Vendor, model, serial and firmware are overwritten by the first
    // BootNotification, so asking for them invites wasted typing.
    expect(screen.queryByLabelText(/Vendor/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Firmware/)).not.toBeInTheDocument()
  })
})

describe('when the server refuses', () => {
  it('shows what it said against the identity', async () => {
    const user = userEvent.setup()
    stubFetch(jsonResponse({ error: "a charger called 'CS-NEW' already exists" }, 409))
    openForm()

    await fillAndSubmit(user, 'CS-NEW')

    expect(await screen.findByText("a charger called 'CS-NEW' already exists")).toBeInTheDocument()
  })

  it('keeps the form, so the operator can change one character', async () => {
    const user = userEvent.setup()
    stubFetch(jsonResponse({ error: 'already exists' }, 409))
    openForm()

    await fillAndSubmit(user, 'CS-NEW')

    expect(await screen.findByText('already exists')).toBeInTheDocument()
    expect(screen.getByLabelText('Identity')).toHaveValue('CS-NEW')
  })
})

describe('once the charger exists', () => {
  const create = async () => {
    const user = userEvent.setup()
    const fetchMock = stubFetch(created())
    const rendered = openForm()
    await fillAndSubmit(user, 'CS-NEW')
    await screen.findByText(/Copy the key now/)
    return { user, fetchMock, ...rendered }
  }

  it('shows the three things to type into it', async () => {
    await create()
    expect(screen.getByText('G4MNQt8MJH0zxSUTxYX4eyZEOdVwNs63')).toBeInTheDocument()
    expect(screen.getByText('ws://localhost:9000/ocpp16/CS-NEW')).toBeInTheDocument()
    expect(screen.getByLabelText('Copy Identity')).toBeInTheDocument()
    expect(screen.getByLabelText('Copy Auth key')).toBeInTheDocument()
    expect(screen.getByLabelText('Copy WebSocket URL')).toBeInTheDocument()
  })

  it('says the key cannot be shown again', async () => {
    await create()
    expect(screen.getByText(/one time it can be shown/)).toBeInTheDocument()
  })

  it('hides the form, so nothing can be submitted twice', async () => {
    await create()
    expect(screen.queryByRole('button', { name: 'Create charger' })).not.toBeInTheDocument()
  })

  it('offers the charger’s own screen', async () => {
    await create()
    expect(screen.getByRole('link', { name: 'Open the charger' })).toHaveAttribute(
      'href',
      '/chargers/CS-NEW'
    )
  })

  it('goes back to an empty form to create another', async () => {
    const { user } = await create()

    await user.click(screen.getByRole('button', { name: 'Create another' }))

    expect(screen.getByLabelText('Identity')).toHaveValue('')
    expect(screen.queryByText(/Copy the key now/)).not.toBeInTheDocument()
  })

  it('puts the new charger in the fleet without waiting for the stream', async () => {
    const user = userEvent.setup()
    const client = testQueryClient()
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, aFleet([aCharger()]))
    stubFetch(created())
    renderAt('/chargers/new', { stream: fakeEventSource(), client })

    await fillAndSubmit(user, 'CS-NEW')
    await screen.findByText(/Copy the key now/)

    // A charger the held list has never seen cannot be slotted in at the right
    // place, so the fleet is marked for refetching instead.
    expect(client.getQueryState(queryKeys.chargerList)?.isInvalidated).toBe(true)
  })
})

describe('the fleet links here', () => {
  it('from its own button', async () => {
    stubFetch(jsonResponse(aFleet([])))
    renderAt('/', { stream: fakeEventSource() })
    expect(await screen.findByRole('link', { name: 'Add a charger' })).toHaveAttribute(
      'href',
      '/chargers/new'
    )
  })
})
