import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createBrowserRouter } from 'react-router'

import { EventStreamProvider } from './events/provider.js'
import { createQueryClient } from './query/client.js'
import { routes } from './app/routes.js'

const queryClient = createQueryClient()
const router = createBrowserRouter(routes)

/**
 * The app, assembled.
 *
 * The query client is created once at module scope rather than per render: it
 * holds the cache, and a client rebuilt on a re-render would throw away
 * everything every screen had loaded.
 *
 * The event stream sits inside the query provider because it writes into that
 * cache, and outside the router because a navigation must not close and reopen
 * it — the server keeps no history, so a stream that reconnects on every click
 * would miss whatever happened in between.
 */
export const App = () => (
  <QueryClientProvider client={queryClient}>
    <EventStreamProvider>
      <RouterProvider router={router} />
    </EventStreamProvider>
  </QueryClientProvider>
)
