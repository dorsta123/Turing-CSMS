import { Link } from 'react-router'

import { buttonQuiet, pageTitle, subtle } from '../ui/styles.js'

export const NotFound = () => (
  <section>
    <h1 className={pageTitle}>No such page</h1>
    <p className={`mt-2 ${subtle}`}>Nothing is served at this address.</p>
    <Link to="/" className={`mt-4 ${buttonQuiet}`}>
      Back to the fleet
    </Link>
  </section>
)
