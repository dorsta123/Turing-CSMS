import { QueryClientProvider } from '@tanstack/react-query'
import { act, render as baseRender, screen } from '@testing-library/react'
import type { ChargerListResponse, CsmsEvent } from '@turing/shared'
import { StrictMode, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { useCsmsEvents, useStreamStatus } from '../../src/events/context.js'
import { EventStreamProvider } from '../../src/events/provider.js'
import { queryKeys } from '../../src/query/keys.js'
import { render, testQueryClient } from '../helpers/render.js'
import { aCharger } from '../helpers/records.js'
import { fakeEventSource } from '../helpers/stream.js'

const anUpdate = (identity = 'CS-1'): CsmsEvent => ({
  type: 'charger.updated',
  at: 'now',
  charger: aCharger({ identity, registrationStatus: 'Pending' }),
})

const Status = () => <span data-testid="status">{useStreamStatus()}</span>

const Log = () => {
  const [seen, setSeen] = useState<string[]>([])
  useCsmsEvents(event => setSeen(before => [...before, event.type]))
  return <span data-testid="log">{seen.join(',')}</span>
}

describe('holding the stream open', () => {
  it('reports the status to whatever asks', () => {
    const stream = fakeEventSource()
    render(<Status />, { stream })

    expect(screen.getByTestId('status')).toHaveTextContent('connecting')
    act(() => void stream.connect())
    expect(screen.getByTestId('status')).toHaveTextContent('open')
    act(() => void stream.fail())
    expect(screen.getByTestId('status')).toHaveTextContent('retrying')
  })

  it('folds what arrives into the query cache', () => {
    const stream = fakeEventSource()
    const client = testQueryClient()
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, { chargers: [aCharger()] })

    render(<Status />, { stream, client })
    act(() => void stream.emit(anUpdate()))

    expect(
      client.getQueryData<ChargerListResponse>(queryKeys.chargerList)?.chargers[0]
        ?.registrationStatus
    ).toBe('Pending')
  })

  it('passes events on to a screen that asked for them', () => {
    const stream = fakeEventSource()
    render(<Log />, { stream })

    act(() => void stream.emit(anUpdate()))
    act(() => void stream.emit({ type: 'stream.lagged', at: 'now', dropped: 2 }))

    expect(screen.getByTestId('log')).toHaveTextContent('charger.updated,stream.lagged')
  })

  it('updates the cache before telling a screen', () => {
    const stream = fakeEventSource()
    const client = testQueryClient()
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, { chargers: [aCharger()] })
    const seen: (string | undefined)[] = []

    const Probe = () => {
      useCsmsEvents(() => {
        seen.push(
          client.getQueryData<ChargerListResponse>(queryKeys.chargerList)?.chargers[0]
            ?.registrationStatus
        )
      })
      return null
    }

    render(<Probe />, { stream, client })
    act(() => void stream.emit(anUpdate()))

    expect(seen).toEqual(['Pending'])
  })

  it('stops listening when a screen unmounts, but keeps the stream', () => {
    const stream = fakeEventSource()
    // One client across both renders: the provider keeps its stream open for as
    // long as the client it writes into is the same one.
    const client = testQueryClient()
    const { rerender } = baseRender(
      <QueryClientProvider client={client}>
        <EventStreamProvider open={stream.open}>
          <Log />
        </EventStreamProvider>
      </QueryClientProvider>
    )

    act(() => void stream.emit(anUpdate()))
    rerender(
      <QueryClientProvider client={client}>
        <EventStreamProvider open={stream.open}>
          <span />
        </EventStreamProvider>
      </QueryClientProvider>
    )

    expect(() => act(() => void stream.emit(anUpdate()))).not.toThrow()
    expect(stream.closedCount()).toBe(0)
  })

  it('closes the stream when the provider goes', () => {
    const stream = fakeEventSource()
    render(<Status />, { stream }).unmount()
    expect(stream.closedCount()).toBe(1)
  })

  it('survives being mounted twice, as StrictMode does in development', () => {
    const stream = fakeEventSource()
    baseRender(
      <StrictMode>
        <QueryClientProvider client={testQueryClient()}>
          <EventStreamProvider open={stream.open}>
            <Log />
          </EventStreamProvider>
        </QueryClientProvider>
      </StrictMode>
    )

    act(() => void stream.emit(anUpdate()))

    // One line, not two: the remount must leave exactly one live subscription.
    expect(screen.getByTestId('log')).toHaveTextContent('charger.updated')
  })

  it('calls a handler that changed between renders, without resubscribing', () => {
    const stream = fakeEventSource()
    const subscribed = vi.fn()

    const Counter = () => {
      const [count, setCount] = useState(0)
      useCsmsEvents(() => {
        subscribed()
        setCount(before => before + 1)
      })
      return <span data-testid="count">{count}</span>
    }

    render(<Counter />, { stream })
    act(() => void stream.emit(anUpdate()))
    act(() => void stream.emit(anUpdate()))

    // Twice, not three times: a handler re-subscribed on every render would be
    // registered more than once by the time the second event arrived.
    expect(subscribed).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('count')).toHaveTextContent('2')
  })
})

describe('without a provider above', () => {
  it('says so rather than quietly receiving nothing', () => {
    // A screen that silently got no events would look exactly like a fleet
    // where nothing is happening.
    expect(() => baseRender(<Status />)).toThrow('EventStreamProvider')
  })
})
