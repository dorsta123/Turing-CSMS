import type { ChargerWithKeyResponse } from '@turing/shared'
import { Link } from 'react-router'
import { useState } from 'react'

import { CreateChargerForm } from '../chargers/CreateChargerForm.js'
import { Credentials } from '../chargers/Credentials.js'
import { useCreateCharger } from '../query/chargers.js'
import { buttonQuiet, card, pageTitle, subtle, wire } from '../ui/styles.js'

/**
 * Create a charger, then show what to type into it.
 *
 * A screen rather than a dialog, so the credentials it ends on have an address
 * of their own: an operator who is mid-way through configuring a charger and
 * clicks something should come back to the key rather than lose it to a
 * dismissed modal.
 *
 * It does not navigate away on success. The key exists only in this response,
 * and a redirect to the charger's screen — which cannot show it — would be
 * throwing away the one thing the operator came here for.
 */
export const NewCharger = () => {
  const [created, setCreated] = useState<ChargerWithKeyResponse | undefined>(undefined)
  const create = useCreateCharger()

  if (created != null) {
    return (
      <section>
        <h1 className={pageTitle}>
          Charger <span className={wire}>{created.identity}</span> created
        </h1>
        <div className="mt-4">
          <Credentials credentials={created} />
        </div>
        <div className="mt-4 flex gap-2">
          <Link to={`/chargers/${encodeURIComponent(created.identity)}`} className={buttonQuiet}>
            Open the charger
          </Link>
          <button type="button" className={buttonQuiet} onClick={() => setCreated(undefined)}>
            Create another
          </button>
        </div>
      </section>
    )
  }

  return (
    <section>
      <h1 className={pageTitle}>Add a charger</h1>
      <p className={`mt-2 ${subtle}`}>
        The charger is created as Pending. It can connect straight away, but it is not accepted
        until you approve it.
      </p>

      <div className={`mt-4 p-4 ${card}`}>
        <CreateChargerForm
          pending={create.isPending}
          serverError={create.error?.message}
          onSubmit={values => {
            create.mutate(values, { onSuccess: setCreated })
          }}
        />
      </div>
    </section>
  )
}
