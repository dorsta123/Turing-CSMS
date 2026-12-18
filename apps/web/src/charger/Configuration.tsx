import type { ConfigKeyRecord } from '@turing/shared'

import { card, fieldLabel, subtle, wire } from '../ui/styles.js'

/**
 * What the charger last told us its configuration is.
 *
 * Our copy of the charger's answer to GetConfiguration, not a desired state:
 * the values here are what the charger reported, and a key it calls read-only
 * is one it will refuse to change.
 */
export const Configuration = ({ keys }: { keys: readonly ConfigKeyRecord[] }) => (
  <section aria-label="Configuration">
    <h2 className={fieldLabel}>Configuration as last read</h2>

    {keys.length === 0 ? (
      <p className={`mt-2 p-4 ${card} ${subtle}`}>
        Nothing read yet. Configuration is read during onboarding, once the charger is approved.
      </p>
    ) : (
      <div className={`mt-2 overflow-hidden ${card}`}>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium text-neutral-600">
                Key
              </th>
              <th scope="col" className="px-4 py-2 font-medium text-neutral-600">
                Value
              </th>
              <th scope="col" className="px-4 py-2 font-medium text-neutral-600">
                Writable
              </th>
            </tr>
          </thead>
          <tbody>
            {keys.map(key => (
              <tr key={key.key} className="border-b border-neutral-100 last:border-0">
                <td className={`px-4 py-1.5 ${wire}`}>{key.key}</td>
                <td className={`px-4 py-1.5 ${wire}`}>{key.value ?? '—'}</td>
                <td className="px-4 py-1.5 text-xs">
                  {key.readonly ? (
                    <span className="text-neutral-500">read-only</span>
                  ) : (
                    <span className="text-neutral-700">writable</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </section>
)
