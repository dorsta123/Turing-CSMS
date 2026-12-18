import type { ChargerRecord, CommandRecord } from '@turing/shared'
import { type FormEvent, useState } from 'react'

import { useSendCommand } from '../query/commands.js'
import { buttonPrimary, card, fieldLabel, subtle, wire } from '../ui/styles.js'
import { type Description, Outcome, TONE, responseOf, unanswered } from './CommandOutcome.js'
import { CONFIG_KEYS, reportedValue } from './config-keys.js'

const describe = (command: CommandRecord, keys: readonly string[]): Description => {
  const failed = unanswered(command)
  if (failed) return failed
  const response = responseOf(command)
  const known = keys.filter(key => reportedValue(response, key) != null).length
  if (known === keys.length) {
    return { tone: 'ok', text: `The charger reported ${known === 1 ? 'its value' : `all ${known} values`}.` }
  }
  return { tone: 'warn', text: `The charger reported ${known} of ${keys.length} values.` }
}

/** One line per key asked for: its value, or why there is none. */
const Results = ({ command, keys }: { command: CommandRecord, keys: readonly string[] }) => {
  const response = responseOf(command)
  const unknown = Array.isArray(response.unknownKey) ? (response.unknownKey as unknown[]) : []
  return (
    <dl
      role="group"
      aria-label="Reported values"
      className="mt-2 divide-y divide-neutral-100 rounded-md border border-neutral-200"
    >
      {keys.map(key => {
        const spec = CONFIG_KEYS.find(s => s.key === key)
        const value = reportedValue(response, key)
        return (
          <div key={key} className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2">
            <dt className={`${wire} text-neutral-900`}>{key}</dt>
            <dd className="text-sm">
              {value != null ? (
                <span className="text-neutral-800">{spec?.show(value) ?? value}</span>
              ) : unknown.includes(key) ? (
                <span className={TONE.warn}>not known to this charger</span>
              ) : (
                <span className={TONE.warn}>no value in the answer</span>
              )}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

/**
 * Ask the charger for the current value of some configuration keys
 * (GetConfiguration, §5.8).
 *
 * Several keys in one call, because that is what the command takes: one
 * request and one answer for everything ticked. Each answer is also written to
 * our copy of the charger's configuration, so the overview shows it too.
 */
export const GetConfiguration = ({ charger }: { charger: ChargerRecord }) => {
  const command = useSendCommand(charger.identity)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(CONFIG_KEYS.map(s => s.key)))
  const [sent, setSent] = useState<readonly string[]>([])

  const online = charger.connectionStatus === 'Online'
  // In the order the keys are listed, whatever order they were ticked in.
  const keys = CONFIG_KEYS.map(s => s.key).filter(key => chosen.has(key))

  const toggle = (key: string) => {
    const next = new Set(chosen)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setChosen(next)
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    setSent(keys)
    void command.send({ action: 'GetConfiguration', payload: { key: keys } })
  }

  return (
    <section aria-label="Get configuration" className={`${card} p-5`}>
      <h3 className="text-sm font-semibold text-neutral-900">Get configuration</h3>
      <p className={`mt-1 ${subtle}`}>Ask the charger for the current value of these keys.</p>

      <form className="mt-4 space-y-4" onSubmit={onSubmit}>
        <fieldset>
          <legend className={fieldLabel}>Keys</legend>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {CONFIG_KEYS.map(spec => (
              <label
                key={spec.key}
                className={`flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 ${
                  chosen.has(spec.key) ? 'border-neutral-900' : 'border-neutral-200 hover:border-neutral-300'
                }`}
              >
                <input
                  type="checkbox"
                  checked={chosen.has(spec.key)}
                  onChange={() => toggle(spec.key)}
                  className="mt-1"
                />
                <span>
                  <span className={`block ${wire} text-neutral-900`}>{spec.key}</span>
                  <span className="block text-xs text-neutral-500">{spec.purpose}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <button type="submit" className={buttonPrimary} disabled={!online || keys.length === 0 || command.busy}>
          Get
        </button>
        {keys.length === 0 && <p className={`text-sm ${TONE.bad}`}>Choose at least one key.</p>}
      </form>

      <div className="mt-3">
        {sent.length > 0 && <Outcome state={command.state} describe={c => describe(c, sent)} />}
        {command.state.phase === 'done' && command.state.command.status === 'Accepted' && (
          <Results command={command.state.command} keys={sent} />
        )}
      </div>
    </section>
  )
}
