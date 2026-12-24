import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ChargerRecord, ConnectorRecord, CsmsEvent } from '@turing/shared'
import { describe, expect, it } from 'vitest'

import { callOf, jsonResponse, stubFetch, stubPendingFetch } from '../helpers/fetch.js'
import { renderAt } from '../helpers/render.js'
import { aCharger, aConnector } from '../helpers/records.js'
import { type FakeEventSource, fakeEventSource } from '../helpers/stream.js'

const detailBody = (
  charger: Partial<ChargerRecord> = {},
  connectors: readonly ConnectorRecord[] = [
    aConnector({ connectorNumber: 0, status: 'Available' }),
    aConnector({ connectorNumber: 1, status: 'Charging', info: 'cable locked' }),
  ],
  configKeys: readonly unknown[] = [
    { chargerId: 1, key: 'HeartbeatInterval', value: '300', readonly: false, readAt: 'now' },
    { chargerId: 1, key: 'SupportedFeatureProfiles', value: 'Core', readonly: true, readAt: 'now' },
  ]
) => jsonResponse({ charger: aCharger(charger), connectors, configKeys })

const openDetail = async (body = detailBody(), stream: FakeEventSource = fakeEventSource()) => {
  const fetchMock = stubFetch(body)
  const rendered = renderAt('/chargers/CS-1', { stream })
  await screen.findByRole('heading', { name: 'CS-1' })
  return { fetchMock, stream, ...rendered }
}

describe('the tabs', () => {
  const tabs = () => within(screen.getByRole('navigation', { name: 'Charger' }))

  it('opens on the overview, with the charger’s details', async () => {
    await openDetail()
    expect(tabs().getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
    expect(tabs().getByRole('link', { name: 'Remote commands' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('region', { name: 'Details' })).toBeInTheDocument()
  })

  it('links each tab to its own address under the charger', async () => {
    await openDetail()
    expect(tabs().getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/chargers/CS-1')
    expect(tabs().getByRole('link', { name: 'Remote commands' })).toHaveAttribute(
      'href',
      '/chargers/CS-1/commands'
    )
  })

  it('switches to remote commands without fetching the charger again', async () => {
    const user = userEvent.setup()
    const { fetchMock, router } = await openDetail()

    await user.click(tabs().getByRole('link', { name: 'Remote commands' }))

    expect(router.state.location.pathname).toBe('/chargers/CS-1/commands')
    expect(screen.getByRole('region', { name: 'Remote commands' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Details' })).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps the charger and its state in view on every tab', async () => {
    stubFetch(detailBody({ registrationStatus: 'Pending' }))
    renderAt('/chargers/CS-1/commands', { stream: fakeEventSource() })
    expect(await screen.findByRole('heading', { name: 'CS-1' })).toBeInTheDocument()
    expect(screen.getByText('Pending')).toBeInTheDocument()
    expect(tabs().getByRole('link', { name: 'Remote commands' })).toHaveAttribute('aria-current', 'page')
  })
})

describe('the header', () => {
  it('shows what the charger said it is', async () => {
    await openDetail()
    expect(screen.getByText('Keba AG')).toBeInTheDocument()
    expect(screen.getByText('KC-P30')).toBeInTheDocument()
    expect(screen.getByText('1.10.1')).toBeInTheDocument()
  })

  it('says unknown for what it has not said yet', async () => {
    await openDetail(detailBody({ vendor: null, model: null, firmwareVersion: null }))
    expect(screen.getAllByText('unknown')).toHaveLength(3)
  })

  it('shows both statuses', async () => {
    await openDetail(detailBody({ registrationStatus: 'Pending' }))
    expect(screen.getByText('Pending')).toBeInTheDocument()
    expect(screen.getByText('Online')).toBeInTheDocument()
  })

  it('says a charger has never been heard from, rather than when it was created', async () => {
    await openDetail(detailBody({ lastSeenAt: null }))
    const lastSeen = screen.getByText('Last seen').parentElement
    expect(within(lastSeen as HTMLElement).getByText('never')).toBeInTheDocument()
  })

  it('shows when it was last heard from', async () => {
    await openDetail(detailBody({ lastSeenAt: '2026-12-15T11:00:00.000Z' }))
    const lastSeen = screen.getByText('Last seen').parentElement
    expect(within(lastSeen as HTMLElement).getByTitle('2026-12-15 11:00:00Z')).toBeInTheDocument()
  })

  it('says when a charger needs onboarding again', async () => {
    await openDetail(detailBody({ needsOnboarding: true }))
    expect(screen.getByText('needs onboarding again')).toBeInTheDocument()
  })

  it('does not say so when it does not', async () => {
    await openDetail()
    expect(screen.queryByText('needs onboarding again')).not.toBeInTheDocument()
  })
})

describe('approving a charger', () => {
  it('is offered only while it is pending', async () => {
    await openDetail(detailBody({ registrationStatus: 'Pending' }))
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
  })

  it('is not offered once it is accepted', async () => {
    await openDetail()
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
  })

  it('is not offered once it is rejected', async () => {
    await openDetail(detailBody({ registrationStatus: 'Rejected' }))
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
  })

  /**
   * Approval does not make a charger `Accepted` — §4.2.1's `Pending` is exactly
   * "accepted, still being configured", and the onboarding run needs it. What
   * approval does record is `needsOnboarding`, and that is the only durable
   * trace of the operator's decision. Reading it back is what stops the screen
   * asking a question it has already been answered.
   */
  it('is not offered again once it has been approved and is awaiting configuration', async () => {
    await openDetail(detailBody({ registrationStatus: 'Pending', needsOnboarding: true }))
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
  })

  it('says the decision was made, rather than leaving it reading as Pending', async () => {
    await openDetail(detailBody({ registrationStatus: 'Pending', needsOnboarding: true }))
    // Both the badge and the panel say it, which is the point: the status in
    // the header and the explanation beneath it now agree.
    expect(screen.getByText('Approved, configuring')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /approved, and waiting to be configured/i })
    ).toBeInTheDocument()
  })

  /**
   * The mutation result is component state and does not survive a reload. A
   * charger approved an hour ago, on a page opened now, has to read as approved
   * from what the server says — which is what went wrong on CS-EVLINK-00003,
   * approved twice because nothing on screen showed the first time.
   */
  it('still reads as approved on a freshly opened page', async () => {
    await openDetail(detailBody({ registrationStatus: 'Pending', needsOnboarding: true }))
    expect(screen.queryByText(/waiting to be accepted/i)).not.toBeInTheDocument()
  })

  it('posts the approval', async () => {
    const user = userEvent.setup()
    const fetchMock = stubFetch(
      detailBody({ registrationStatus: 'Pending' }),
      jsonResponse({ charger: aCharger(), onboardingStarted: true })
    )
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    await screen.findByRole('button', { name: 'Approve' })

    await user.click(screen.getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(callOf(fetchMock, 1).url).toBe('/api/chargers/CS-1/approve')
  })

  it('says configuration is running when the charger was connected', async () => {
    const user = userEvent.setup()
    stubFetch(
      detailBody({ registrationStatus: 'Pending' }),
      jsonResponse({ charger: aCharger(), onboardingStarted: true })
    )
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    await user.click(await screen.findByRole('button', { name: 'Approve' }))

    expect(await screen.findByText(/being written now/)).toBeInTheDocument()
  })

  it('says configuration waits when the charger was not', async () => {
    const user = userEvent.setup()
    stubFetch(
      detailBody({ registrationStatus: 'Pending' }),
      jsonResponse({ charger: aCharger(), onboardingStarted: false })
    )
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    await user.click(await screen.findByRole('button', { name: 'Approve' }))

    expect(await screen.findByText(/when the charger next connects/)).toBeInTheDocument()
  })

  it('posts a rejection', async () => {
    const user = userEvent.setup()
    const fetchMock = stubFetch(
      detailBody({ registrationStatus: 'Pending' }),
      jsonResponse({ charger: aCharger({ registrationStatus: 'Rejected' }) })
    )
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    await user.click(await screen.findByRole('button', { name: 'Reject' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(callOf(fetchMock, 1).url).toBe('/api/chargers/CS-1/reject')
  })

  it('reports a refusal from the server', async () => {
    const user = userEvent.setup()
    stubFetch(
      detailBody({ registrationStatus: 'Pending' }),
      jsonResponse({ error: 'no charger called that' }, 404)
    )
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    await user.click(await screen.findByRole('button', { name: 'Approve' }))

    expect(await screen.findByText('no charger called that')).toBeInTheDocument()
  })
})

describe('the connectors', () => {
  it('shows one card per connector, connector 0 included', async () => {
    await openDetail()
    expect(screen.getByText('Connector 0 — the charge point')).toBeInTheDocument()
    expect(screen.getByText('Connector 1')).toBeInTheDocument()
  })

  it('shows what each one reported', async () => {
    await openDetail()
    expect(screen.getByText('Charging')).toBeInTheDocument()
    expect(screen.getByText('cable locked')).toBeInTheDocument()
  })

  it('shows the charger’s own time and ours separately', async () => {
    // They disagree after an outage, when a charger replays what it buffered —
    // which is the whole reason both are stored and both are shown.
    await openDetail(
      detailBody({}, [
        aConnector({
          connectorNumber: 1,
          reportedAt: '2026-12-15T10:00:00.000Z',
          receivedAt: '2026-12-15T11:30:00.000Z',
        }),
      ])
    )

    const said = screen.getByText('Charger said').parentElement
    const reached = screen.getByText('Reached us').parentElement
    expect(within(said as HTMLElement).getByTitle('2026-12-15 10:00:00Z')).toBeInTheDocument()
    expect(within(reached as HTMLElement).getByTitle('2026-12-15 11:30:00Z')).toBeInTheDocument()
  })

  it('says when there are no connector rows at all', async () => {
    await openDetail(detailBody({}, []))
    expect(screen.getByText(/No connector rows/)).toBeInTheDocument()
  })
})

describe('the configuration', () => {
  it('lists what the charger last reported', async () => {
    await openDetail()
    expect(screen.getByText('HeartbeatInterval')).toBeInTheDocument()
    expect(screen.getByText('300')).toBeInTheDocument()
  })

  it('says which keys the charger refuses to change', async () => {
    await openDetail()
    const row = screen.getByText('SupportedFeatureProfiles').closest('tr')
    expect(within(row as HTMLElement).getByText('read-only')).toBeInTheDocument()
  })

  it('says nothing has been read when nothing has', async () => {
    await openDetail(detailBody({}, [], []))
    expect(screen.getByText(/Nothing read yet/)).toBeInTheDocument()
  })
})

describe('the live frame log', () => {
  const aFrame = (overrides: Partial<Extract<CsmsEvent, { type: 'ocpp.message' }>> = {}): CsmsEvent => ({
    type: 'ocpp.message',
    at: '2026-12-15T12:34:56.000Z',
    identity: 'CS-1',
    direction: 'in',
    raw: '[2,"42","Heartbeat",{}]',
    action: 'Heartbeat',
    ...overrides,
  })

  const frames = () => within(screen.getByRole('region', { name: 'Live frames' }))

  it('keeps its frames when the operator switches tab and back', async () => {
    const user = userEvent.setup()
    const { stream } = await openDetail()
    const tabs = within(screen.getByRole('navigation', { name: 'Charger' }))

    await user.click(tabs.getByRole('link', { name: 'Remote commands' }))
    // Sent while the overview is not on screen: the case that used to be lost.
    act(() => void stream.emit(aFrame({ raw: '[2,"7","StatusNotification",{}]', action: 'StatusNotification' })))
    await user.click(tabs.getByRole('link', { name: 'Overview' }))

    expect(frames().getByText('StatusNotification')).toBeInTheDocument()
  })

  it('shows the same frames on the remote commands tab', async () => {
    const user = userEvent.setup()
    const { stream } = await openDetail()
    act(() => void stream.emit(aFrame()))
    await user.click(
      within(screen.getByRole('navigation', { name: 'Charger' })).getByRole('link', { name: 'Remote commands' })
    )
    expect(screen.getByRole('region', { name: 'Remote commands' })).toBeInTheDocument()
    expect(frames().getByText('Heartbeat')).toBeInTheDocument()
  })

  it('lists newest first, and oldest first on request', async () => {
    const user = userEvent.setup()
    const { stream } = await openDetail()
    act(() => void stream.emit(aFrame({ at: '2026-12-15T12:00:02.000Z', raw: '[2,"2","Heartbeat",{}]', action: 'Heartbeat' })))
    act(() => void stream.emit(aFrame({ at: '2026-12-15T12:00:01.000Z', raw: '[2,"1","BootNotification",{}]', action: 'BootNotification' })))
    expect(within(frames().getByRole('group', { name: 'Order' })).getByRole('button', { name: 'Newest first' }))
      .toHaveAttribute('aria-pressed', 'true')
    expect(frames().getAllByText(/^(Heartbeat|BootNotification)$/).map(n => n.textContent)).toEqual(['Heartbeat', 'BootNotification'])

    await user.click(frames().getByRole('button', { name: 'Oldest first' }))
    expect(frames().getAllByText(/^(Heartbeat|BootNotification)$/).map(n => n.textContent)).toEqual(['BootNotification', 'Heartbeat'])
  })

  it('starts empty, and says there is no history', async () => {
    await openDetail()
    expect(screen.getByText(/no history to replay/)).toBeInTheDocument()
  })

  it('shows a frame as it arrives', async () => {
    const { stream } = await openDetail()
    act(() => void stream.emit(aFrame()))
    expect(await screen.findByText('Heartbeat')).toBeInTheDocument()
  })

  it('shows the time and the outcome', async () => {
    const { stream } = await openDetail()
    act(() => void stream.emit(aFrame({ direction: 'out', outcome: 'Accepted', durationMs: 12 })))

    // Scoped to the log: `Accepted` is also this charger's registration status,
    // and a bare query would be satisfied by the badge in the header.
    const log = within(screen.getByRole('region', { name: 'Live frames' }))
    expect(await screen.findByText('12:34:56.000')).toBeInTheDocument()
    expect(log.getByText('Accepted')).toBeInTheDocument()
    expect(log.getByText('12 ms')).toBeInTheDocument()
  })

  it('says which way each frame went', async () => {
    const { stream } = await openDetail()
    act(() => void stream.emit(aFrame({ direction: 'in' })))
    expect(await screen.findByText('from charger')).toBeInTheDocument()
  })

  it('points the arrow the way the frame went', async () => {
    const { stream } = await openDetail()
    act(() => void stream.emit(aFrame({ direction: 'in', action: 'Heartbeat' })))
    act(() => void stream.emit(aFrame({ direction: 'out', action: 'GetConfiguration' })))

    // The glyph is hidden from screen readers, which have the words instead —
    // but it is what everyone else reads first, so it has to be right.
    const log = within(screen.getByRole('region', { name: 'Live frames' }))
    const inbound = (await log.findByText('Heartbeat')).closest('button')
    const outbound = log.getByText('GetConfiguration').closest('button')
    expect(inbound?.textContent).toContain('←')
    expect(outbound?.textContent).toContain('→')
  })

  it('ignores another charger’s frames', async () => {
    const { stream } = await openDetail()
    act(() => void stream.emit(aFrame({ identity: 'CS-OTHER', action: 'StatusNotification' })))
    await waitFor(() => expect(screen.queryByText('StatusNotification')).not.toBeInTheDocument())
  })

  it('shows the JSON when a line is opened', async () => {
    const user = userEvent.setup()
    const { stream } = await openDetail()
    act(() => void stream.emit(aFrame()))

    await user.click(await screen.findByRole('button', { expanded: false }))

    expect(await screen.findByText(/"Heartbeat"/)).toBeInTheDocument()
  })

  it('closes it again', async () => {
    const user = userEvent.setup()
    const { stream } = await openDetail()
    act(() => void stream.emit(aFrame()))

    const line = await screen.findByRole('button', { expanded: false })
    await user.click(line)
    await user.click(await screen.findByRole('button', { expanded: true }))

    expect(screen.queryByText(/"Heartbeat"/)).not.toBeInTheDocument()
  })

  it('admits a gap rather than quietly missing lines', async () => {
    const { stream } = await openDetail()
    act(() => void stream.emit({ type: 'stream.lagged', at: 'now', dropped: 3 }))
    expect(await screen.findByText(/3 events dropped/)).toBeInTheDocument()
  })
})

describe('re-issuing the key', () => {
  it('warns before it is clicked, not after', async () => {
    await openDetail()
    expect(screen.getByText(/stops working immediately/)).toBeInTheDocument()
  })

  it('shows the new key once', async () => {
    const user = userEvent.setup()
    stubFetch(
      detailBody(),
      jsonResponse({
        identity: 'CS-1',
        authKey: 'a-brand-new-key',
        websocketUrl: 'ws://localhost:9000/ocpp16/CS-1',
        charger: aCharger(),
      })
    )
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    await user.click(await screen.findByRole('button', { name: 'Issue a new key' }))

    expect(await screen.findByText('a-brand-new-key')).toBeInTheDocument()
    expect(screen.getByText(/one time it can be shown/)).toBeInTheDocument()
  })

  it('reports a failure to issue one', async () => {
    const user = userEvent.setup()
    stubFetch(detailBody(), jsonResponse({ error: 'no charger called that' }, 404))
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    await user.click(await screen.findByRole('button', { name: 'Issue a new key' }))

    expect(await screen.findByText('no charger called that')).toBeInTheDocument()
  })
})

describe('while the charger is being read', () => {
  it('says which one', async () => {
    stubPendingFetch()
    renderAt('/chargers/CS-1', { stream: fakeEventSource() })
    expect(await screen.findByText(/Loading/)).toBeInTheDocument()
  })
})

describe('staying live', () => {
  it('follows the charger as the server reports it', async () => {
    const { stream } = await openDetail(detailBody({ registrationStatus: 'Pending' }))
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()

    act(() =>
      void stream.emit({
        type: 'charger.updated',
        at: 'now',
        charger: aCharger({ registrationStatus: 'Accepted' }),
      })
    )

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
    )
  })
})
