import type { RouteObject } from 'react-router'

import { ChargerCommands } from '../screens/ChargerCommands.js'
import { ChargerDetail } from '../screens/ChargerDetail.js'
import { ChargerOverview } from '../screens/ChargerOverview.js'
import { Fleet } from '../screens/Fleet.js'
import { NewCharger } from '../screens/NewCharger.js'
import { NotFound } from '../screens/NotFound.js'
import { Sessions } from '../screens/Sessions.js'
import { Settings } from '../screens/Settings.js'
import { Layout } from './Layout.js'

/**
 * Every address this app answers.
 *
 * Exported as plain route objects rather than as a built router, so that the
 * app can mount them in a browser router and a test can mount the same ones in
 * a memory router. A test that declared its own routes would be testing a
 * second app that happens to resemble this one.
 *
 * No loaders: the data comes from TanStack Query, which has the cache, the
 * live stream folded into it, and the retry policy. Splitting fetching between
 * a loader and a query would mean two answers to "what does this screen know".
 *
 * Tariffs and Sessions are absent until there are tariffs and sessions —
 * Phases 4 and 3. A navigation entry leading to an empty page is a promise the
 * build cannot keep.
 */
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <Fleet /> },
      // react-router ranks a static segment above a dynamic one, so this wins
      // over `chargers/:identity` whatever order they are written in. The cost
      // is that a charger named exactly `new` — which the identity pattern
      // permits — would have no screen of its own.
      { path: 'chargers/new', element: <NewCharger /> },
      {
        path: 'chargers/:identity',
        element: <ChargerDetail />,
        children: [
          { index: true, element: <ChargerOverview /> },
          { path: 'commands', element: <ChargerCommands /> },
        ],
      },
      { path: 'sessions', element: <Sessions /> },
      { path: 'settings', element: <Settings /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]
