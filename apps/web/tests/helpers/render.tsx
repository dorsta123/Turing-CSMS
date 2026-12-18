import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type RenderResult, render as baseRender } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { RouterProvider, createMemoryRouter } from 'react-router'

import { EventStreamProvider } from '../../src/events/provider.js'
import { routes } from '../../src/app/routes.js'
import { fakeEventSource } from './stream.js'

/**
 * A client that fails fast.
 *
 * The real policy retries a 5xx three times, which in a test means a failure
 * takes three round trips to become visible and every stubbed error needs three
 * responses queued behind it. The policy itself is tested on its own.
 */
export const testQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

export interface RenderOptions {
  readonly client?: QueryClient
  /** Give a stream to drive, or leave it out for no provider at all. */
  readonly stream?: ReturnType<typeof fakeEventSource>
}

const wrap = (children: ReactNode, options: RenderOptions, client: QueryClient) => {
  const inner =
    options.stream == null ? (
      children
    ) : (
      <EventStreamProvider open={options.stream.open}>{children}</EventStreamProvider>
    )
  return <QueryClientProvider client={client}>{inner}</QueryClientProvider>
}

/** Render a component with the providers it needs, and nothing more. */
export const render = (
  ui: ReactElement,
  options: RenderOptions = {}
): RenderResult & { readonly client: QueryClient } => {
  const client = options.client ?? testQueryClient()
  return { client, ...baseRender(wrap(ui, options, client)) }
}

/**
 * Render the real route table at an address.
 *
 * The app's own routes, not a copy: a test that declared its own would be
 * checking a second app that happens to resemble this one.
 */
export const renderAt = (
  path: string,
  options: RenderOptions = {}
): RenderResult & {
  readonly client: QueryClient
  readonly router: ReturnType<typeof createMemoryRouter>
} => {
  const client = options.client ?? testQueryClient()
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  return { client, router, ...baseRender(wrap(<RouterProvider router={router} />, options, client)) }
}
