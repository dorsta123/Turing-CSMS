import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { jsonResponse, stubFetch } from '../helpers/fetch.js'
import { aFleet } from '../helpers/records.js'
import { renderAt } from '../helpers/render.js'
import { fakeEventSource } from '../helpers/stream.js'

const emptyFleet = () => stubFetch(jsonResponse(aFleet([])))

describe('the shell', () => {
  it('names the product', () => {
    emptyFleet()
    renderAt('/', { stream: fakeEventSource() })
    expect(screen.getByText('Turing-CSMS')).toBeInTheDocument()
  })

  it('offers only the screens that exist', () => {
    emptyFleet()
    renderAt('/', { stream: fakeEventSource() })
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(within(nav).getAllByRole('link').map(link => link.textContent)).toEqual([
      'Fleet',
      'Sessions',
      'Settings',
    ])
  })

  it('marks the screen you are on', () => {
    emptyFleet()
    renderAt('/settings', { stream: fakeEventSource() })
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(within(nav).getByRole('link', { name: 'Fleet' })).not.toHaveAttribute('aria-current')
  })

  it('does not mark the fleet as current on every screen', () => {
    stubFetch(jsonResponse({ charger: {}, connectors: [], configKeys: [] }))
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(within(nav).getByRole('link', { name: 'Fleet' })).not.toHaveAttribute('aria-current')
  })

  it('puts the screen in a main landmark', () => {
    emptyFleet()
    renderAt('/', { stream: fakeEventSource() })
    expect(within(screen.getByRole('main')).getByRole('heading')).toHaveTextContent('Fleet')
  })

  it('navigates without reloading', async () => {
    const user = userEvent.setup()
    stubFetch(jsonResponse(aFleet([])), jsonResponse({ allowUnknownChargers: false }))
    const { router } = renderAt('/', { stream: fakeEventSource() })

    await user.click(screen.getByRole('link', { name: 'Settings' }))

    expect(router.state.location.pathname).toBe('/settings')
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument()
  })
})

describe('saying whether the view is live', () => {
  it('starts out connecting', () => {
    emptyFleet()
    renderAt('/', { stream: fakeEventSource() })
    expect(screen.getByRole('status')).toHaveTextContent('connecting')
  })

  it('says it is live once connected', () => {
    emptyFleet()
    const stream = fakeEventSource()
    renderAt('/', { stream })
    act(() => void stream.connect())
    expect(screen.getByRole('status')).toHaveTextContent('live')
  })

  it('admits it when the stream drops, rather than looking idle', () => {
    emptyFleet()
    const stream = fakeEventSource()
    renderAt('/', { stream })
    act(() => void stream.connect())
    act(() => void stream.fail())
    expect(screen.getByRole('status')).toHaveTextContent('reconnecting')
  })
})
