import {
  type ChargerRecord,
  type CommandRecord,
  type ConfigKeyRecord,
  configValueProblem,
} from '@turing/shared'
import { type FormEvent, useState } from 'react'

import { useSendCommand } from '../query/commands.js'
import { RadioCards } from '../ui/RadioCards.js'
import { buttonPrimary, card, fieldLabel, subtle } from '../ui/styles.js'
import { exactTime } from '../ui/time.js'
import { type Description, Outcome, TONE, responseOf, unanswered } from './CommandOutcome.js'
import { ConfigValueEditor } from './ConfigValueEditor.js'
import { CONFIG_KEYS, type ConfigKeySpec } from './config-keys.js'

const KEY_OPTIONS = CONFIG_KEYS.map(spec => ({
  value: spec.key,
  label: spec.key,
  description: spec.purpose,
}))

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
        <RadioCards
          legend="Key"
          name="change-configuration-key"
          options={KEY_OPTIONS}
          selected={selected}
          onSelect={setSelected}
          columns={3}
        />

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

        <ConfigValueEditor
          editor={spec.editor}
          value={value}
          onChange={setValue}
          invalid={problem != null}
        />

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
