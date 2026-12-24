import { NavLink, Outlet } from 'react-router'

import { StreamIndicator } from './StreamIndicator.js'

const NAV = [
  { to: '/', label: 'Fleet', end: true },
  { to: '/sessions', label: 'Sessions', end: false },
  { to: '/settings', label: 'Settings', end: false },
] as const

const linkClass = ({ isActive }: { isActive: boolean }): string =>
  `rounded-md px-3 py-1.5 text-sm font-medium ${
    isActive ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100'
  }`

/**
 * The frame every screen sits in.
 *
 * The navigation is a `nav` and the screen is a `main` because that is what a
 * screen reader needs to skip between them, and because it is what a test
 * queries by: `getByRole('main')` is a description of the page, whereas a
 * div-with-a-class is a description of this week's markup.
 */
export const Layout = () => (
  <div className="min-h-screen bg-neutral-50 text-neutral-900">
    <header className="border-b border-neutral-200 bg-white">
      <div className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3">
        <span className="font-semibold tracking-tight">Turing-CSMS</span>
        <nav aria-label="Main" className="flex items-center gap-1">
          {NAV.map(item => (
            <NavLink key={item.to} to={item.to} end={item.end} className={linkClass}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto">
          <StreamIndicator />
        </div>
      </div>
    </header>

    <main className="mx-auto max-w-6xl px-6 py-6">
      <Outlet />
    </main>
  </div>
)
