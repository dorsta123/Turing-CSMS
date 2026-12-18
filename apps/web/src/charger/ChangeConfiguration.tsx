import {
  type ChargerRecord,
  type CommandRecord,
  type ConfigKeyRecord,
  MEASURANDS,
  configValueProblem,
} from '@turing/shared'
import { type FormEvent, useState } from 'react'

import { useSendCommand } from '../query/commands.js'
import { buttonPrimary, card, fieldLabel, input, subtle, wire } from '../ui/styles.js'
import { exactTime } from '../ui/time.js'
import { type Description, Outcome, TONE, responseOf, unanswered } from './CommandOutcome.js'
import { CONFIG_KEYS, type ConfigKeySpec } from './config-keys.js'

const describe = (command: CommandRecord, spec: ConfigKeySpec, value: string): Description => {
  const failed = unanswered(command)
  if (failed) return failed
  switch (responseOf(command).status) {
    case 'Accepted':
      return { tone: 'ok', text: spec.accepted(value) }
    case 'RebootRequired':
      return {
        tone: 'warn',
        text: 'Accepted, but takes effect only after the charger reboots. Until then it keeps its old value.',
      }
    case 'NotSupported':
      return { tone: 'bad', text: `The charger does not support changing ${spec.key}.` }
    case 'Rejected':
      return { tone: 'bad', text: 'Rejected by the charger.' }
    default:
      return { tone: 'warn', text: 'The charger answered without a status.' }
  }
}

/** A tooltip only: an unreadable timestamp loses the tooltip, not the screen. */
const readAtTitle = (readAt: string): string | undefined =>
  Number.isNaN(Date.parse(readAt)) ? undefined : `read ${exactTime(readAt)}`

const MeasurandsEditor = ({ value, onChange }: { value: string, onChange: (value: string) => void }) => {
  const chosen = new Set(value === '' ? [] : value.split(','))
  // Rebuilt in the spec's order whatever order they were ticked in, so the
  // same choice is always the same string.
  const toggle = (measurand: string) => {
    const next = new Set(chosen)
    if (next.has(measurand)) next.delete(measurand)
    else next.add(measurand)
    onChange(MEASURANDS.filter(m => next.has(m)).join(','))
  }
  return (
    <fieldset>
      <legend className={fieldLabel}>Measurands</legend>
      <div className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
        {MEASURANDS.map(measurand => (
          <label key={measurand} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={chosen.has(measurand)} onChange={() => toggle(measurand)} />
            <span className={wire}>{measurand}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/**
 * Change one configuration key on the charger (ChangeConfiguration, §5.3).
 *
 * One key per call, because that is what the command takes. The editor follows
 * the key: seconds for the intervals, a checklist for the sampled measurands.
 * What the charger last reported is shown above it, because that is the truth
 * until the charger accepts something else.
 */
export const ChangeConfiguration = ({
  charger,
  configKeys,
}: {
  charger: ChargerRecord
  configKeys: readonly ConfigKeyRecord[]
}) => {
  const command = useSendCommand(charger.identity)
  const [selected, setSelected] = useState(CONFIG_KEYS[0]?.key ?? '')
  // Per key, and only once the operator has edited it: until then the editor
  // follows what we know, so a Get that brings a new value moves it too.
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({})
  const [sent, setSent] = useState<{ spec: ConfigKeySpec, value: string } | undefined>(undefined)

  const spec = CONFIG_KEYS.find(s => s.key === selected) ?? CONFIG_KEYS[0]
  if (spec == null) return null

  const reported = configKeys.find(k => k.key === spec.key)
  const value = drafts[spec.key] ?? spec.initial(charger, reported?.value ?? undefined)
  const problem = configValueProblem(spec.key, value)
  const online = charger.connectionStatus === 'Online'
  const setValue = (next: string) => setDrafts(current => ({ ...current, [spec.key]: next }))

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (problem != null) return
    setSent({ spec, value })
    void command.send({ action: 'ChangeConfiguration', payload: { key: spec.key, value } })
  }

  return (
    <section aria-label="Change configuration" className={`${card} p-5`}>
      <h3 className="text-sm font-semibold text-neutral-900">Change configuration</h3>
      <p className={`mt-1 ${subtle}`}>Set a new value for one configuration key.</p>

      <form className="mt-4 space-y-4" onSubmit={onSubmit} noValidate>
        <fieldset>
          <legend className={fieldLabel}>Key</legend>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {CONFIG_KEYS.map(option => (
              <label
                key={option.key}
                className={`flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 ${
                  selected === option.key ? 'border-neutral-900' : 'border-neutral-200 hover:border-neutral-300'
                }`}
              >
                <input
                  type="radio"
                  name="change-configuration-key"
                  value={option.key}
                  checked={selected === option.key}
                  onChange={() => setSelected(option.key)}
                  className="mt-1"
                />
                <span>
                  <span className={`block ${wire} text-neutral-900`}>{option.key}</span>
                  <span className="block text-xs text-neutral-500">{option.purpose}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {spec.expected != null && (
            <div>
              <dt className={fieldLabel}>CSMS expects</dt>
              <dd className="mt-0.5 text-sm text-neutral-800">{spec.expected(charger)}</dd>
            </div>
          )}
          <div>
            <dt className={fieldLabel}>Charger last reported</dt>
            <dd className="mt-0.5 text-sm text-neutral-800">
              {reported?.value != null ? (
                <span title={readAtTitle(reported.readAt)}>{spec.show(reported.value)}</span>
              ) : (
                <span className="text-neutral-400">not read yet</span>
              )}
              {reported?.readonly === true && (
                <span className="ml-2 text-xs text-amber-700">read-only on this charger</span>
              )}
            </dd>
          </div>
        </dl>

        {spec.editor.kind === 'seconds' ? (
          <div>
            <label htmlFor="change-configuration-value" className={fieldLabel}>
              New value
            </label>
            <p className={subtle}>
              In seconds, {spec.editor.min}–{spec.editor.max}.
            </p>
            <input
              id="change-configuration-value"
              type="number"
              inputMode="numeric"
              min={spec.editor.min}
              max={spec.editor.max}
              step={1}
              className={`${input} mt-1 max-w-36`}
              value={value}
              onChange={event => setValue(event.target.value)}
              aria-invalid={problem != null}
            />
          </div>
        ) : (
          <MeasurandsEditor value={value} onChange={setValue} />
        )}

        <button type="submit" className={buttonPrimary} disabled={!online || problem != null || command.busy}>
          Set
        </button>
        {problem != null && <p className={`text-sm ${TONE.bad}`}>{problem}.</p>}
      </form>

      <div className="mt-3">
        {sent != null && (
          <Outcome state={command.state} describe={c => describe(c, sent.spec, sent.value)} />
        )}
      </div>
    </section>
  )
}
