import { zodResolver } from '@hookform/resolvers/zod'
import { type CreateChargerInput, createChargerSchema } from '@turing/shared'
import { useForm } from 'react-hook-form'

import { buttonPrimary, fieldLabel, input, subtle } from '../ui/styles.js'

export interface CreateChargerFormProps {
  readonly onSubmit: (values: CreateChargerInput) => void
  readonly pending: boolean
  /** What the server said, when it refused what this form sent. */
  readonly serverError?: string
}

/**
 * What an operator has to decide before a charger can connect.
 *
 * Validated against the same Zod schema the server validates against, imported
 * rather than restated, so the rules cannot drift apart: the identity pattern
 * here is the identity pattern the API enforces.
 *
 * The descriptive fields the schema also accepts — vendor, model, serial,
 * firmware — are deliberately not asked for. The charger reports all four at
 * its first BootNotification and we overwrite whatever was typed, so asking
 * invites an operator to enter something that will be silently replaced.
 */
export const CreateChargerForm = ({ onSubmit, pending, serverError }: CreateChargerFormProps) => {
  const form = useForm<CreateChargerInput>({
    resolver: zodResolver(createChargerSchema),
    defaultValues: { identity: '', connectorCount: 1, heartbeatIntervalS: 300 },
  })

  const identityError = form.formState.errors.identity?.message ?? serverError

  return (
    <form className="space-y-4" onSubmit={e => void form.handleSubmit(onSubmit)(e)} noValidate>
      <div>
        <label className={fieldLabel} htmlFor="identity">
          Identity
        </label>
        <input id="identity" className={`mt-1 ${input}`} {...form.register('identity')} />
        <p className={`mt-1 ${subtle}`}>
          Exactly what the charger will send in its URL. Compared case-sensitively.
        </p>
        {identityError != null && <p className="mt-1 text-sm text-red-600">{identityError}</p>}
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className={fieldLabel} htmlFor="connectorCount">
            Connectors
          </label>
          <input
            id="connectorCount"
            type="number"
            className={`mt-1 ${input}`}
            {...form.register('connectorCount', { valueAsNumber: true })}
          />
          <p className={`mt-1 ${subtle}`}>Sockets, not counting connector 0.</p>
          {form.formState.errors.connectorCount != null && (
            <p className="mt-1 text-sm text-red-600">
              {form.formState.errors.connectorCount.message}
            </p>
          )}
        </div>

        <div>
          <label className={fieldLabel} htmlFor="heartbeatIntervalS">
            Heartbeat (seconds)
          </label>
          <input
            id="heartbeatIntervalS"
            type="number"
            className={`mt-1 ${input}`}
            {...form.register('heartbeatIntervalS', { valueAsNumber: true })}
          />
          <p className={`mt-1 ${subtle}`}>What we will tell it to use once accepted.</p>
          {form.formState.errors.heartbeatIntervalS != null && (
            <p className="mt-1 text-sm text-red-600">
              {form.formState.errors.heartbeatIntervalS.message}
            </p>
          )}
        </div>
      </div>

      <button type="submit" className={buttonPrimary} disabled={pending}>
        {pending ? 'Creating…' : 'Create charger'}
      </button>
    </form>
  )
}
