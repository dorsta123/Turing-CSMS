import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { jsonResponse, stubFetch } from '../helpers/fetch.js'
import { renderAt } from '../helpers/render.js'
import { aCharger, aConnector, aFleet } from '../helpers/records.js'
import { fakeEventSource } from '../helpers/stream.js'

const detail = () =>
  stubFetch(
    jsonResponse({
      charger: aCharger({ registrationStatus: 'Pending' }),
      connectors: [aConnector(), aConnector({ connectorNumber: 2 })],
      configKeys: [],
    })
  )

describe('where each address leads', () => {
  it('shows the fleet at the root', () => {
    stubFetch(jsonResponse(aFleet([])))
    renderAt('/', { stream: fakeEventSource() })
    expect(screen.getByRole('heading', { name: 'Fleet' })).toBeInTheDocument()
  })

  it('shows the settings', async () => {
    stubFetch(jsonResponse({ allowUnknownChargers: false }))
    renderAt('/settings', { stream: fakeEventSource() })
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument()
  })

  it('shows one charger, named by the address', async () => {
    detail()
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    expect(await screen.findByRole('heading', { name: 'CS-1' })).toBeInTheDocument()
  })

  it('fetches the charger the address names', () => {
    const fetchMock = detail()
    // Not CS-1: a screen that ignored its parameter and asked for the charger
    // every other test uses would pass all of them.
    renderAt('/chargers/CS-SEVEN', { stream: fakeEventSource() })
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/chargers/CS-SEVEN')
  })

  it('shows what the server said about that charger', async () => {
    detail()
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    await screen.findByRole('heading', { name: 'CS-1' })
    expect(screen.getByText('Pending')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Connectors' })).toBeInTheDocument()
  })

  it('reports a charger that is not there', async () => {
    stubFetch(jsonResponse({ error: "no charger called 'CS-9'" }, 404))
    renderAt('/chargers/CS-9', { stream: fakeEventSource() })
    expect(await screen.findByText("no charger called 'CS-9'")).toBeInTheDocument()
  })

  it('says plainly that an unknown address is nothing', () => {
    renderAt('/nowhere', { stream: fakeEventSource() })
    expect(screen.getByRole('heading', { name: 'No such page' })).toBeInTheDocument()
  })

  it('offers a way back from an unknown address', () => {
    renderAt('/nowhere', { stream: fakeEventSource() })
    expect(screen.getByRole('link', { name: 'Back to the fleet' })).toHaveAttribute('href', '/')
  })

  it('keeps the shell around an unknown address', () => {
    renderAt('/nowhere', { stream: fakeEventSource() })
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
  })
})
