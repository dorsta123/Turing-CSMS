import { pageTitle, subtle } from '../ui/styles.js'

/**
 * The fleet table.
 *
 * A placeholder until subpart 2.5: the data layer it will read from is in
 * place, and this exists so the shell's routing is real rather than a route
 * table with nothing behind it.
 */
export const Fleet = () => (
  <section>
    <h1 className={pageTitle}>Fleet</h1>
    <p className={`mt-2 ${subtle}`}>The charger table lands in the next subpart.</p>
  </section>
)
