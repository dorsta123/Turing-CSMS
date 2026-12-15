import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { jsonResponse, stubFetch } from '../helpers/fetch.js'
import { renderAt } from '../helpers/render.js'
import { aCharger, aConnector } from '../helpers/records.js'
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
    stubFetch(jsonResponse({ chargers: [] }))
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
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/chargers/CS-1')
  })

  it('shows what the server said about that charger', async () => {
    detail()
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    expect(await screen.findByText(/Pending · Online · 2 connectors/)).toBeInTheDocument()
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
