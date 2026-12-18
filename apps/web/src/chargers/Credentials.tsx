import type { ChargerWithKeyResponse } from '@turing/shared'

import { CopyButton } from '../ui/CopyButton.js'
import { card, fieldLabel, wire } from '../ui/styles.js'

export interface CredentialsProps {
  readonly credentials: ChargerWithKeyResponse
  readonly copy?: (text: string) => Promise<void>
}

const ROW = 'border-t border-neutral-100 first:border-0'

const Field = ({
  label,
  value,
  copy,
}: {
  label: string
  value: string
  copy?: (text: string) => Promise<void>
}) => (
  <div className={`flex items-center justify-between gap-4 py-3 ${ROW}`}>
    <div className="min-w-0">
      <div className={fieldLabel}>{label}</div>
      <div className={`mt-1 break-all ${wire}`}>{value}</div>
    </div>
    <CopyButton value={value} label={label} copy={copy} />
  </div>
)

/**
 * The three things an operator types into a charger.
 *
 * Shown once, and said to be shown once. Only a hash of the key is kept, so
 * this is not a reminder that can be asked for again — the alternative on the
 * charger's side is a new key, which is a different thing and is offered
 * elsewhere.
 */
export const Credentials = ({ credentials, copy }: CredentialsProps) => (
  <div className={`p-4 ${card}`}>
    <p className="text-sm font-medium text-amber-800">
      Copy the key now. It is stored only as a hash, so this is the one time it can be shown.
    </p>
    <div className="mt-2">
      <Field label="Identity" value={credentials.identity} copy={copy} />
      <Field label="Auth key" value={credentials.authKey} copy={copy} />
      <Field label="WebSocket URL" value={credentials.websocketUrl} copy={copy} />
    </div>
  </div>
)
